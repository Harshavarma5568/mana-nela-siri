import { sessionMethods } from "./payment-session.js";
import {
  CaptureReconciliationStatus,
  PaymentStatus,
  Prisma,
} from "@prisma/client";

import { prisma } from "../config/prisma.js";

export class PaymentCaptureError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "PaymentCaptureError";
  }
}

/**
 * This input must come from a server-side Razorpay payment fetch.
 * Never pass raw browser callback data directly to this service.
 */
export interface VerifiedGatewayCapture {
  method?: string;
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  created_at: number;
}

function validateGatewayCapture(gateway: VerifiedGatewayCapture): Date {
  if (
    !gateway.id?.trim() ||
    !gateway.order_id?.trim() ||
    !Number.isSafeInteger(gateway.amount) ||
    gateway.amount <= 0 ||
    gateway.currency !== "INR" ||
    gateway.status !== "captured" ||
    gateway.captured !== true ||
    !Number.isSafeInteger(gateway.created_at) ||
    gateway.created_at <= 0
  ) {
    throw new PaymentCaptureError(
      "Gateway capture details are invalid or incomplete.",
      "INVALID_GATEWAY_CAPTURE",
    );
  }

  const gatewayCreatedAt = new Date(gateway.created_at * 1000);

  if (!Number.isFinite(gatewayCreatedAt.getTime())) {
    throw new PaymentCaptureError(
      "Gateway payment creation timestamp is invalid.",
      "INVALID_GATEWAY_TIMESTAMP",
    );
  }

  return gatewayCreatedAt;
}

function isPrismaCode(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === code
  );
}

/**
 * Persists a captured Razorpay payment independently of order fulfilment.
 *
 * This function does not allocate a capture or consume stock.
 * Repeated delivery of the same gateway payment ID is idempotent.
 */
export async function recordVerifiedPaymentCapture(
  paymentRecordId: string,
  gateway: VerifiedGatewayCapture,
) {
  if (!paymentRecordId?.trim()) {
    throw new PaymentCaptureError(
      "Internal payment record ID is required.",
      "INVALID_PAYMENT_RECORD_ID",
    );
  }

  const gatewayCreatedAt = validateGatewayCapture(gateway);
  const expectedMethods = sessionMethods(paymentRecordId);
  let method = gateway.method;
  // Legacy webhook projections omit method. Fetch only for scoped sessions,
  // outside the transaction, and retain the capture for review on uncertainty.
  if (expectedMethods && !method) {
    try {
      const { razorpay } = await import("../config/razorpay.js");
      const details = await razorpay?.payments.fetch(gateway.id);
      if (details?.id === gateway.id && details.order_id === gateway.order_id &&
          details.amount === gateway.amount && details.currency === gateway.currency &&
          details.status === "captured" && details.captured === true) method = details.method;
    } catch {
      method = undefined;
    }
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        const initialPayment = await tx.payment.findUnique({
          where: { id: paymentRecordId },
          select: {
            id: true,
            orderId: true,
          },
        });

        if (!initialPayment) {
          throw new PaymentCaptureError(
            "Payment record was not found.",
            "PAYMENT_RECORD_NOT_FOUND",
          );
        }

        // Serialize capture recording with allocation and refund
        // reconciliation using the same order-first lock protocol.
        const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Order"
          WHERE "id" = ${initialPayment.orderId}
          FOR UPDATE
        `;

        if (lockedOrders.length !== 1) {
          throw new PaymentCaptureError(
            "Order was not found during capture recording.",
            "CAPTURE_ORDER_NOT_FOUND",
          );
        }

        // Re-read payment data after acquiring the order lock.
        const payment = await tx.payment.findUnique({
          where: { id: paymentRecordId },
          select: {
            id: true,
            orderId: true,
            amountPaise: true,
            currency: true,
            gatewayOrderId: true,
            gatewayPaymentId: true,
            status: true,
          },
        });

        if (!payment || payment.orderId !== initialPayment.orderId) {
          throw new PaymentCaptureError(
            "Payment record changed or disappeared during capture recording.",
            "CAPTURE_PAYMENT_CHANGED",
          );
        }

        if (
          payment.gatewayOrderId !== gateway.order_id ||
          payment.amountPaise !== gateway.amount ||
          payment.currency !== gateway.currency
        ) {
          throw new PaymentCaptureError(
            "Gateway capture does not match the stored payment.",
            "PAYMENT_CAPTURE_MISMATCH",
          );
        }

        const capture = await tx.paymentCapture.upsert({
          where: {
            gatewayPaymentId: gateway.id,
          },
          create: {
            paymentId: payment.id,
            gatewayPaymentId: gateway.id,
            amountPaise: gateway.amount,
            currency: gateway.currency,
            gatewayCreatedAt,
            reconciliationStatus:
              CaptureReconciliationStatus.PENDING_REVIEW,
          },
          update: {},
        });

        // A gateway payment ID must never silently move between
        // internal payment records or change its financial details.
        if (
          capture.paymentId !== payment.id ||
          capture.amountPaise !== gateway.amount ||
          capture.currency !== gateway.currency
        ) {
          throw new PaymentCaptureError(
            "Existing capture conflicts with the verified gateway payment.",
            "CAPTURE_IDENTITY_CONFLICT",
          );
        }

        // Keep the legacy gatewayPaymentId as the first recorded
        // capture pointer. Never overwrite it with a later capture.
        if (payment.gatewayPaymentId === null) {
          await tx.payment.updateMany({
            where: {
              id: payment.id,
              gatewayPaymentId: null,
            },
            data: {
              gatewayPaymentId: gateway.id,
            },
          });
        }

        if (
          payment.status !== PaymentStatus.REFUNDED &&
          capture.reconciliationStatus !==
            CaptureReconciliationStatus.REFUNDED
        ) {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: PaymentStatus.CAPTURED,
            },
          });
        }

        if (expectedMethods && !expectedMethods.some(allowed => allowed === method) &&
            capture.reconciliationStatus === CaptureReconciliationStatus.PENDING_REVIEW) {
          await tx.order.updateMany({
            where: { id: payment.orderId, status: "PENDING_PAYMENT" },
            data: { status: "PAYMENT_REVIEW" },
          });
          await tx.payment.updateMany({
            where: { id: payment.id, reconciliationStatus: "NOT_REQUIRED" },
            data: { reconciliationStatus: "PENDING_REVIEW", reconciliationReason: "Capture method requires review." },
          });
        }

        return {
          captureId: capture.id,
          paymentId: payment.id,
          orderId: payment.orderId,
          gatewayPaymentId: capture.gatewayPaymentId,
          reconciliationStatus: capture.reconciliationStatus,
          recordedAt: capture.recordedAt,
          orderFulfilmentDecided: false as const,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );
  } catch (error) {
    if (isPrismaCode(error, "P2034")) {
      throw new PaymentCaptureError(
        "Capture recording encountered a concurrent transaction. Retry safely.",
        "CAPTURE_TRANSACTION_CONFLICT",
      );
    }

    throw error;
  }
}
