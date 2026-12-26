import {
  GatewayRefundStatus,
  RefundReconciliationStatus,
  Prisma,
} from "@prisma/client";

import { prisma } from "../config/prisma.js";

export class RefundServiceError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "RefundServiceError";
  }
}

/**
 * This input must come from a server-side Razorpay refund fetch.
 * Never pass raw browser callback data directly to this service.
 */
export interface VerifiedGatewayRefund {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: "pending" | "processed" | "failed";
  created_at: number;
}

function validateGatewayRefund(
  gateway: VerifiedGatewayRefund,
): Date {
  if (
    !gateway.id?.trim() ||
    !gateway.payment_id?.trim() ||
    !Number.isSafeInteger(gateway.amount) ||
    gateway.amount <= 0 ||
    gateway.currency !== "INR" ||
    !["pending", "processed", "failed"].includes(gateway.status) ||
    !Number.isSafeInteger(gateway.created_at) ||
    gateway.created_at <= 0
  ) {
    throw new RefundServiceError(
      "Gateway refund details are invalid or incomplete.",
      "INVALID_GATEWAY_REFUND",
    );
  }

  const createdAt = new Date(gateway.created_at * 1000);

  if (!Number.isFinite(createdAt.getTime())) {
    throw new RefundServiceError(
      "Gateway refund creation timestamp is invalid.",
      "INVALID_REFUND_TIMESTAMP",
    );
  }

  return createdAt;
}

function mapGatewayStatus(
  status: VerifiedGatewayRefund["status"],
): GatewayRefundStatus {
  switch (status) {
    case "pending":
      return GatewayRefundStatus.PENDING;
    case "processed":
      return GatewayRefundStatus.PROCESSED;
    case "failed":
      return GatewayRefundStatus.FAILED;
  }
}

function isPrismaCode(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === code
  );
}

/**
 * Records a verified Razorpay refund independently of order fulfilment.
 *
 * Refund amounts in PENDING and PROCESSED states are included in the
 * cumulative safety check. FAILED refunds are excluded.
 *
 * This function does not initiate refunds, alter stock, release
 * reservations, or reverse order fulfilment.
 */
export async function recordVerifiedGatewayRefund(
  gateway: VerifiedGatewayRefund,
  expectedPaymentId?: string,
) {
  const gatewayCreatedAt = validateGatewayRefund(gateway);
  const incomingStatus = mapGatewayStatus(gateway.status);

  try {
    return await prisma.$transaction(
      async (tx) => {
        const initialCapture = await tx.paymentCapture.findUnique({
          where: {
            gatewayPaymentId: gateway.payment_id,
          },
          select: {
            id: true,
            paymentId: true,
            payment: {
              select: {
                orderId: true,
              },
            },
          },
        });

        if (!initialCapture) {
          throw new RefundServiceError(
            "Captured payment was not found for this refund.",
            "REFUND_CAPTURE_NOT_FOUND",
          );
        }

        if (expectedPaymentId !== undefined && initialCapture.paymentId !== expectedPaymentId) {
          throw new RefundServiceError(
            "Refund capture does not belong to the expected payment.",
            "REFUND_PAYMENT_OWNERSHIP_MISMATCH",
          );
        }

        // Keep the same order-first lock protocol as capture recording
        // and payment allocation.
        const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Order"
          WHERE "id" = ${initialCapture.payment.orderId}
          FOR UPDATE
        `;

        if (lockedOrders.length !== 1) {
          throw new RefundServiceError(
            "Order was not found during refund recording.",
            "REFUND_ORDER_NOT_FOUND",
          );
        }

        // Re-read the capture after acquiring the order lock.
        const capture = await tx.paymentCapture.findUnique({
          where: {
            gatewayPaymentId: gateway.payment_id,
          },
          select: {
            id: true,
            paymentId: true,
            amountPaise: true,
            currency: true,
            payment: {
              select: {
                orderId: true,
              },
            },
          },
        });

        if (
          !capture ||
          capture.id !== initialCapture.id ||
          capture.paymentId !== initialCapture.paymentId ||
          capture.payment.orderId !== initialCapture.payment.orderId
        ) {
          throw new RefundServiceError(
            "Payment capture changed during refund recording.",
            "REFUND_CAPTURE_CHANGED",
          );
        }

        if (
          capture.currency !== gateway.currency ||
          gateway.amount > capture.amountPaise
        ) {
          throw new RefundServiceError(
            "Gateway refund does not match the captured payment.",
            "REFUND_FINANCIAL_MISMATCH",
          );
        }

        const existing = await tx.refund.findUnique({
          where: {
            gatewayRefundId: gateway.id,
          },
        });

        if (
          existing &&
          (
            existing.paymentCaptureId !== capture.id ||
            existing.amountPaise !== gateway.amount ||
            existing.currency !== gateway.currency
          )
        ) {
          throw new RefundServiceError(
            "Existing refund ID conflicts with the verified refund.",
            "REFUND_IDENTITY_CONFLICT",
          );
        }

        // Terminal gateway states must not regress because of a stale
        // pending response. Conflicting terminal states require review.
        let effectiveStatus = incomingStatus;
        let requiresManualReview = false;

        if (existing) {
          if (
            existing.gatewayStatus !== GatewayRefundStatus.PENDING &&
            incomingStatus === GatewayRefundStatus.PENDING
          ) {
            effectiveStatus = existing.gatewayStatus;
          } else if (
            existing.gatewayStatus !== GatewayRefundStatus.PENDING &&
            incomingStatus !== existing.gatewayStatus
          ) {
            effectiveStatus = existing.gatewayStatus;
            requiresManualReview = true;
          }
        }

        const otherRefunds = await tx.refund.findMany({
          where: {
            paymentCaptureId: capture.id,
            gatewayRefundId: {
              not: gateway.id,
            },
            gatewayStatus: {
              in: [
                GatewayRefundStatus.PENDING,
                GatewayRefundStatus.PROCESSED,
              ],
            },
          },
          select: {
            amountPaise: true,
          },
        });

        const otherRefundTotal = otherRefunds.reduce(
          (total, refund) => total + refund.amountPaise,
          0,
        );

        const currentRefundCounts =
          effectiveStatus !== GatewayRefundStatus.FAILED;

        const prospectiveTotal =
          otherRefundTotal +
          (currentRefundCounts ? gateway.amount : 0);

        if (
          !Number.isSafeInteger(otherRefundTotal) ||
          !Number.isSafeInteger(prospectiveTotal) ||
          prospectiveTotal > capture.amountPaise
        ) {
          requiresManualReview = true;
        }

        const gatewayStatusChanged =
          existing !== null &&
          effectiveStatus !== existing.gatewayStatus;

        const reconciliationStatus =
          requiresManualReview
            ? RefundReconciliationStatus.MANUAL_REVIEW
            : gatewayStatusChanged &&
                existing?.reconciliationStatus !==
                  RefundReconciliationStatus.MANUAL_REVIEW
              ? RefundReconciliationStatus.PENDING_REVIEW
              : existing?.reconciliationStatus ??
                RefundReconciliationStatus.PENDING_REVIEW;

        const refund = await tx.refund.upsert({
          where: {
            gatewayRefundId: gateway.id,
          },
          create: {
            paymentCaptureId: capture.id,
            gatewayRefundId: gateway.id,
            amountPaise: gateway.amount,
            currency: gateway.currency,
            gatewayStatus: effectiveStatus,
            reconciliationStatus,
            gatewayCreatedAt,
            // First local observation of a verified processed refund.
            processedAt: effectiveStatus === GatewayRefundStatus.PROCESSED ? new Date() : null,
          },
          update: {
            ...(gatewayStatusChanged && effectiveStatus === GatewayRefundStatus.PROCESSED
              ? { processedAt: new Date() } : {}),
            gatewayStatus: effectiveStatus,
            reconciliationStatus,
          },
        });

        return {
          refundId: refund.id,
          gatewayRefundId: refund.gatewayRefundId,
          paymentCaptureId: refund.paymentCaptureId,
          gatewayStatus: refund.gatewayStatus,
          reconciliationStatus: refund.reconciliationStatus,
          amountPaise: refund.amountPaise,
          cumulativeRefundAmountPaise: prospectiveTotal,
          captureAmountPaise: capture.amountPaise,
          orderFulfilmentDecided: false as const,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );
  } catch (error) {
    if (error instanceof RefundServiceError) {
      throw error;
    }

    if (isPrismaCode(error, "P2034")) {
      throw new RefundServiceError(
        "Refund recording encountered a concurrent transaction. Retry safely.",
        "REFUND_TRANSACTION_CONFLICT",
      );
    }

    if (isPrismaCode(error, "P2002")) {
      throw new RefundServiceError(
        "A concurrent refund recording caused an identity conflict. Retry and reconcile.",
        "REFUND_UNIQUE_CONFLICT",
      );
    }

    throw error;
  }
}
