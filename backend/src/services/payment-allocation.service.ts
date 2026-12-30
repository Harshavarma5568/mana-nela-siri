import { inboxChanged } from "../notifications/inbox-events.js";
import { isRefundBlockingAllocation } from "../workers/webhook-refund-policy.js";
import {
  CaptureReconciliationStatus,
  OrderStatus,
  PaymentAllocationSource,
  PaymentReconciliationStatus,
  PaymentStatus,
  Prisma,
} from "@prisma/client";

import { prisma } from "../config/prisma.js";
import { InventoryError, inventoryTime, isTransactionConflict } from "./inventory.service.js";
import {
  consumeOrderReservationsInTransaction,
} from "./inventory-payment.transaction.js";

const TRANSACTION_RETRIES = 3;

export class PaymentAllocationError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "PaymentAllocationError";
  }
}

type AllocationOutcome =
  | {
      status: "ALLOCATED";
      orderId: string;
      captureId: string;
      allocationId: string;
      alreadyAllocated: boolean;
    }
  | {
      status: "DUPLICATE_REVIEW";
      orderId: string;
      captureId: string;
    }
  | {
      status: "MANUAL_REVIEW";
      orderId: string;
      captureId: string;
      reason: string;
    };

function isReservationConflict(error: unknown): boolean {
  return (
    error instanceof InventoryError &&
    [
      "RESERVATION_EXPIRED",
      "RESERVATION_NOT_AVAILABLE",
      "ORDER_STATUS_CONFLICT",
    ].includes(error.code)
  );
}

/**
 * Locks the order row so concurrent capture allocations for the same
 * order are serialized. The model's unique allocation constraints
 * provide an additional database-level safeguard.
 */
async function lockOrder(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Order"
    WHERE "id" = ${orderId}
    FOR UPDATE
  `;

  if (rows.length !== 1) {
    throw new PaymentAllocationError(
      "Order was not found.",
      "ORDER_NOT_FOUND",
    );
  }
}

async function markCaptureForManualReview(
  captureId: string,
  reason: string,
): Promise<AllocationOutcome> {
  return prisma.$transaction(
    async (tx) => {
      const initialCapture = await tx.paymentCapture.findUnique({
        where: { id: captureId },
        select: {
          id: true,
          payment: {
            select: {
              orderId: true,
            },
          },
        },
      });

      if (!initialCapture) {
        throw new PaymentAllocationError(
          "Capture was not found.",
          "CAPTURE_NOT_FOUND",
        );
      }

      const orderId = initialCapture.payment.orderId;

      await lockOrder(tx, orderId);

      const capture = await tx.paymentCapture.findUnique({
        where: { id: captureId },
        select: {
          id: true,
          paymentId: true,
          reconciliationStatus: true,
          payment: {
            select: {
              orderId: true,
            },
          },
        },
      });

      if (!capture || capture.payment.orderId !== orderId) {
        throw new PaymentAllocationError(
          "Capture association changed during review.",
          "CAPTURE_ASSOCIATION_CONFLICT",
        );
      }

      const currentStatus = capture.reconciliationStatus;

      const existingAllocation =
        await tx.orderPaymentAllocation.findUnique({
          where: { orderId },
        });

      if (existingAllocation) {
        if (existingAllocation.paymentCaptureId === captureId) {
          if (
            currentStatus ===
            CaptureReconciliationStatus.ALLOCATED_TO_ORDER
          ) {
            return {
              status: "ALLOCATED",
              orderId,
              captureId,
              allocationId: existingAllocation.id,
              alreadyAllocated: true,
            };
          }

          return {
            status: "MANUAL_REVIEW",
            orderId,
            captureId,
            reason: `EXISTING_ALLOCATION_CAPTURE_STATUS_${currentStatus}`,
          };
        }

        if (
          currentStatus === CaptureReconciliationStatus.PENDING_REVIEW
        ) {
          await tx.paymentCapture.updateMany({
            where: {
              id: captureId,
              reconciliationStatus:
                CaptureReconciliationStatus.PENDING_REVIEW,
            },
            data: {
              reconciliationStatus:
                CaptureReconciliationStatus.DUPLICATE_REVIEW,
            },
          });

          await tx.payment.update({
            where: { id: capture.paymentId },
            data: {
              reconciliationStatus:
                PaymentReconciliationStatus.PENDING_REVIEW,
              reconciliationReason:
                "Additional captured payment requires duplicate-payment review.",
            },
          });

          return {
            status: "DUPLICATE_REVIEW",
            orderId,
            captureId,
          };
        }

        if (
          currentStatus === CaptureReconciliationStatus.DUPLICATE_REVIEW
        ) {
          return {
            status: "DUPLICATE_REVIEW",
            orderId,
            captureId,
          };
        }

        return {
          status: "MANUAL_REVIEW",
          orderId,
          captureId,
          reason: `CAPTURE_STATUS_${currentStatus}`,
        };
      }

      if (
        currentStatus !== CaptureReconciliationStatus.PENDING_REVIEW
      ) {
        return {
          status: "MANUAL_REVIEW",
          orderId,
          captureId,
          reason: `CAPTURE_STATUS_${currentStatus}`,
        };
      }

      await tx.paymentCapture.updateMany({
        where: {
          id: captureId,
          reconciliationStatus:
            CaptureReconciliationStatus.PENDING_REVIEW,
        },
        data: {
          reconciliationStatus:
            CaptureReconciliationStatus.LATE_PAYMENT_REVIEW,
        },
      });

      await tx.payment.update({
        where: { id: capture.paymentId },
        data: {
          reconciliationStatus:
            PaymentReconciliationStatus.PENDING_REVIEW,
          reconciliationReason: reason,
        },
      });

      await tx.order.updateMany({
        where: {
          id: orderId,
          status: OrderStatus.PENDING_PAYMENT,
        },
        data: {
          status: OrderStatus.PAYMENT_REVIEW,
        },
      });

      return {
        status: "MANUAL_REVIEW",
        orderId,
        captureId,
        reason,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5000,
      timeout: 15000,
    },
  );
}

/**
 * Allocates an already-persisted, server-verified capture to its order.
 *
 * Capture recording and order allocation are deliberately separate.
 * A failed allocation never deletes or rolls back the recorded capture.
 */
export async function allocateCapturedPaymentToOrder(
  captureId: string,
): Promise<AllocationOutcome> {
  if (!captureId?.trim()) {
    throw new PaymentAllocationError(
      "Capture ID is required.",
      "INVALID_CAPTURE_ID",
    );
  }

  for (let attempt = 1; attempt <= TRANSACTION_RETRIES; attempt++) {
    try {
      const outcome = await prisma.$transaction(
        async (tx): Promise<AllocationOutcome> => {
          const initialCapture = await tx.paymentCapture.findUnique({
            where: { id: captureId },
            select: {
              id: true,
              paymentId: true,
              amountPaise: true,
              currency: true,
              reconciliationStatus: true,
              payment: {
                select: {
                  orderId: true,
                  amountPaise: true,
                  currency: true,
                  status: true,
                  reconciliationStatus: true,
                },
              },
            },
          });

          if (!initialCapture) {
            throw new PaymentAllocationError(
              "Capture was not found.",
              "CAPTURE_NOT_FOUND",
            );
          }

          const orderId = initialCapture.payment.orderId;

          await lockOrder(tx, orderId);

          const capture = await tx.paymentCapture.findUnique({
            where: { id: captureId },
            select: {
              refunds: { select: { gatewayStatus: true, reconciliationStatus: true } },
              id: true,
              paymentId: true,
              amountPaise: true,
              currency: true,
              reconciliationStatus: true,
              payment: {
                select: {
                  orderId: true,
                  amountPaise: true,
                  currency: true,
                  status: true,
                  reconciliationStatus: true,
                },
              },
            },
          });

          if (!capture || capture.payment.orderId !== orderId) {
            throw new PaymentAllocationError(
              "Capture association changed.",
              "CAPTURE_ASSOCIATION_CONFLICT",
            );
          }

          const order = await tx.order.findUnique({
            where: { id: orderId },
            select: {
              id: true,
              status: true,
              totalPaise: true,
            },
          });

          if (!order) {
            throw new PaymentAllocationError(
              "Order was not found.",
              "ORDER_NOT_FOUND",
            );
          }


          const existingAllocation =
            await tx.orderPaymentAllocation.findUnique({
              where: { orderId },
            });

          if (existingAllocation) {
            if (existingAllocation.paymentCaptureId === captureId) {
              if (
                capture.reconciliationStatus ===
                  CaptureReconciliationStatus.ALLOCATED_TO_ORDER &&
                capture.payment.reconciliationStatus ===
                  PaymentReconciliationStatus.RESOLVED
              ) {
                return {
                  status: "ALLOCATED",
                  orderId,
                  captureId,
                  allocationId: existingAllocation.id,
                  alreadyAllocated: true,
                };
              }

              return {
                status: "MANUAL_REVIEW",
                orderId,
                captureId,
                reason: "EXISTING_ALLOCATION_REQUIRES_RECONCILIATION",
              };
            }

            if (
              capture.reconciliationStatus ===
              CaptureReconciliationStatus.ALLOCATED_TO_ORDER
            ) {
              throw new PaymentAllocationError(
                "Capture is marked allocated but belongs to a different allocation.",
                "ALLOCATION_RECORD_INCONSISTENCY",
              );
            }

            // Never overwrite an existing review or refund decision.
            if (
              capture.reconciliationStatus !==
              CaptureReconciliationStatus.PENDING_REVIEW
            ) {
              if (
                capture.reconciliationStatus ===
                CaptureReconciliationStatus.DUPLICATE_REVIEW
              ) {
                return {
                  status: "DUPLICATE_REVIEW",
                  orderId,
                  captureId,
                };
              }

              return {
                status: "MANUAL_REVIEW",
                orderId,
                captureId,
                reason: `CAPTURE_STATUS_${capture.reconciliationStatus}`,
              };
            }

            await tx.paymentCapture.update({
              where: { id: captureId },
              data: {
                reconciliationStatus:
                  CaptureReconciliationStatus.DUPLICATE_REVIEW,
              },
            });

            await tx.payment.update({
              where: { id: capture.paymentId },
              data: {
                reconciliationStatus:
                  PaymentReconciliationStatus.PENDING_REVIEW,
                reconciliationReason:
                  "Additional captured payment requires duplicate-payment review.",
              },
            });

            return {
              status: "DUPLICATE_REVIEW",
              orderId,
              captureId,
            };
          }

          if (
            capture.reconciliationStatus ===
              CaptureReconciliationStatus.REFUND_PENDING ||
            capture.reconciliationStatus ===
              CaptureReconciliationStatus.REFUNDED ||
            capture.payment.status === PaymentStatus.REFUNDED ||
            capture.refunds.some(isRefundBlockingAllocation)
          ) {
            return {
              status: "MANUAL_REVIEW",
              orderId,
              captureId,
              reason: "REFUND_RECONCILIATION_REQUIRED",
            };
          }

          if (
            capture.payment.status !== PaymentStatus.CAPTURED ||
            capture.amountPaise !== order.totalPaise ||
            capture.payment.amountPaise !== order.totalPaise ||
            capture.currency !== "INR" ||
            capture.payment.currency !== "INR"
          ) {
            throw new PaymentAllocationError(
              "Capture and order financial details do not match.",
              "ALLOCATION_AMOUNT_MISMATCH",
            );
          }

          if (
            capture.reconciliationStatus ===
              CaptureReconciliationStatus.ALLOCATED_TO_ORDER
          ) {
            throw new PaymentAllocationError(
              "Capture is marked allocated but its allocation record is missing.",
              "ALLOCATION_RECORD_INCONSISTENCY",
            );
          }

          // Only a newly recorded, pending capture may enter
          // the automatic allocation workflow.
          // Manual-review and refund states require an explicit
          // administrative workflow and must never be reset by retries.
          if (
            capture.reconciliationStatus ===
            CaptureReconciliationStatus.DUPLICATE_REVIEW
          ) {
            return {
              status: "DUPLICATE_REVIEW",
              orderId,
              captureId,
            };
          }

          if (
            capture.reconciliationStatus !==
            CaptureReconciliationStatus.PENDING_REVIEW
          ) {
            return {
              status: "MANUAL_REVIEW",
              orderId,
              captureId,
              reason: `CAPTURE_STATUS_${capture.reconciliationStatus}`,
            };
          }

          if (order.status !== OrderStatus.PENDING_PAYMENT) {
            await tx.paymentCapture.update({
              where: { id: captureId },
              data: {
                reconciliationStatus:
                  CaptureReconciliationStatus.LATE_PAYMENT_REVIEW,
              },
            });

            await tx.payment.update({
              where: { id: capture.paymentId },
              data: {
                reconciliationStatus:
                  PaymentReconciliationStatus.PENDING_REVIEW,
                reconciliationReason:
                  "Order is not awaiting payment; manual review is required.",
              },
            });

            return {
              status: "MANUAL_REVIEW",
              orderId,
              captureId,
              reason: "ORDER_NOT_PENDING_PAYMENT",
            };
          }

          const now = await inventoryTime(tx);

          const reservations = await tx.stockReservation.findMany({
            where: { orderId },
            select: {
              status: true,
              expiresAt: true,
            },
          });

          const reservationsValid =
            reservations.length > 0 &&
            reservations.every(
              (reservation) =>
                reservation.status === "ACTIVE" &&
                reservation.expiresAt > now,
            );

          if (!reservationsValid) {
            await tx.paymentCapture.update({
              where: { id: captureId },
              data: {
                reconciliationStatus:
                  CaptureReconciliationStatus.LATE_PAYMENT_REVIEW,
              },
            });

            await tx.payment.update({
              where: { id: capture.paymentId },
              data: {
                reconciliationStatus:
                  PaymentReconciliationStatus.PENDING_REVIEW,
                reconciliationReason:
                  "Stock reservations are missing or expired after successful payment.",
              },
            });

            await tx.order.updateMany({
              where: {
                id: orderId,
                status: OrderStatus.PENDING_PAYMENT,
              },
              data: {
                status: OrderStatus.PAYMENT_REVIEW,
              },
            });

            return {
              status: "MANUAL_REVIEW",
              orderId,
              captureId,
              reason: "RESERVATIONS_UNAVAILABLE",
            };
          }

          // A consumption conflict rolls back the allocation before manual review.
          const allocation = await tx.orderPaymentAllocation.create({
            data: {
              orderId,
              paymentCaptureId: captureId,
              // The deferred inbox trigger consumes this obligation at commit.
              paidNoticePending: true,
              source: PaymentAllocationSource.AUTOMATIC,
              allocationReason:
                "Verified Razorpay capture allocated with active stock reservations.",
            },
          });

          await consumeOrderReservationsInTransaction(tx, orderId);

          await tx.paymentCapture.update({
            where: { id: captureId },
            data: {
              reconciliationStatus:
                CaptureReconciliationStatus.ALLOCATED_TO_ORDER,
            },
          });

          await tx.payment.update({
            where: { id: capture.paymentId },
            data: {
              reconciliationStatus:
                PaymentReconciliationStatus.RESOLVED,
              reconciliationReason: null,
            },
          });

          return {
            status: "ALLOCATED",
            orderId,
            captureId,
            allocationId: allocation.id,
            alreadyAllocated: false,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 15000,
        },
      );
      // Never signal an uncommitted order. Reconnects read the durable log.
      if (outcome.status === "ALLOCATED" && !outcome.alreadyAllocated) inboxChanged();
      return outcome;
    } catch (error) {
      if (isTransactionConflict(error)) {
        if (attempt < TRANSACTION_RETRIES) {
          continue;
        }

        throw new PaymentAllocationError(
          "Allocation could not complete after transaction retries. The capture remains recorded for safe retry.",
          "ALLOCATION_RETRY_EXHAUSTED",
        );
      }

      if (isReservationConflict(error)) {
        try {
          return await markCaptureForManualReview(
            captureId,
            `Reservation allocation failed: ${error instanceof InventoryError ? error.code : "UNKNOWN"}.`,
          );
        } catch (reviewError) {
          if (isTransactionConflict(reviewError) && attempt < TRANSACTION_RETRIES) {
            continue;
          }

          throw new PaymentAllocationError(
            "Allocation failed and manual review could not be recorded. Retry reconciliation safely.",
            "MANUAL_REVIEW_RECORDING_FAILED",
          );
        }
      }

      throw error;
    }
  }

  throw new PaymentAllocationError(
    "Allocation retry limit reached.",
    "ALLOCATION_RETRY_EXHAUSTED",
  );
}
