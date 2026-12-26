import { createHmac, timingSafeEqual } from "node:crypto";
import { isRefundBlockingAllocation } from "../workers/webhook-refund-policy.js";

import {
  CaptureReconciliationStatus,
  PaymentReconciliationStatus,
  PaymentStatus,
} from "@prisma/client";

import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { razorpay, razorpayConfigured } from "../config/razorpay.js";
import {
  recordVerifiedPaymentCapture,
} from "./payment-capture.service.js";
import {
  allocateCapturedPaymentToOrder,
} from "./payment-allocation.service.js";
import {
  recordVerifiedGatewayRefund,
} from "./refund.service.js";

export class PaymentVerificationError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "PaymentVerificationError";
  }
}

export interface RazorpayVerificationInput {
  orderId: string;
  razorpayPaymentId: string;
  razorpayOrderId: string;
  razorpaySignature: string;
}

function validateInput(input: RazorpayVerificationInput): void {
  if (
    !input.razorpayPaymentId?.trim() ||
    !input.razorpayOrderId?.trim() ||
    !input.razorpaySignature?.trim()
  ) {
    throw new PaymentVerificationError(
      "Payment verification details are incomplete.",
      "INVALID_VERIFICATION_INPUT",
    );
  }
}

function getErrorCode(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }

  return "UNKNOWN_ALLOCATION_ERROR";
}

async function recordRefundState(
  captureId: string,
  paymentId: string,
  orderId: string,
  fullyRefunded: boolean,
): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      // Match the allocation service's order-first locking protocol.
      const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Order"
        WHERE "id" = ${orderId}
        FOR UPDATE
      `;

      if (lockedOrders.length !== 1) {
        throw new PaymentVerificationError(
          "Order was not found during refund reconciliation.",
          "REFUND_ORDER_NOT_FOUND",
        );
      }

      const capture = await tx.paymentCapture.findUnique({
        where: { id: captureId },
        select: {
          paymentId: true,
          reconciliationStatus: true,
        },
      });

      if (!capture) {
        throw new PaymentVerificationError(
          "Recorded capture was not found during refund reconciliation.",
          "REFUND_CAPTURE_NOT_FOUND",
        );
      }

      if (capture.paymentId !== paymentId) {
        throw new PaymentVerificationError(
          "Capture does not belong to the expected payment.",
          "REFUND_CAPTURE_PAYMENT_MISMATCH",
        );
      }

      const allocation = await tx.orderPaymentAllocation.findUnique({
        where: { paymentCaptureId: captureId },
        select: { orderId: true },
      });

      if (allocation && allocation.orderId !== orderId) {
        throw new PaymentVerificationError(
          "Capture allocation belongs to a different order.",
          "REFUND_ALLOCATION_ORDER_MISMATCH",
        );
      }

      const isAllocated = allocation !== null;

      // An allocated capture must retain its allocation state.
      // Also preserve ALLOCATED_TO_ORDER if its allocation record is
      // unexpectedly missing; that inconsistency requires manual review.
      const preserveCaptureStatus =
        isAllocated ||
        capture.reconciliationStatus ===
          CaptureReconciliationStatus.ALLOCATED_TO_ORDER;

      const nextCaptureStatus = isAllocated
        ? CaptureReconciliationStatus.ALLOCATED_TO_ORDER
        : capture.reconciliationStatus ===
            CaptureReconciliationStatus.ALLOCATED_TO_ORDER
          ? CaptureReconciliationStatus.ALLOCATED_TO_ORDER
          : capture.reconciliationStatus ===
              CaptureReconciliationStatus.REFUNDED
            ? CaptureReconciliationStatus.REFUNDED
            : fullyRefunded
              ? CaptureReconciliationStatus.REFUNDED
              : CaptureReconciliationStatus.REFUND_PENDING;

      await tx.paymentCapture.update({
        where: { id: captureId },
        data: {
          reconciliationStatus: nextCaptureStatus,
        },
      });

      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status:
            fullyRefunded ||
            capture.reconciliationStatus ===
              CaptureReconciliationStatus.REFUNDED
              ? PaymentStatus.REFUNDED
              : PaymentStatus.CAPTURED,
          reconciliationStatus:
            PaymentReconciliationStatus.PENDING_REVIEW,
          reconciliationReason: isAllocated
            ? fullyRefunded
              ? "Gateway reports a full refund after payment allocation. Preserve allocation and require refund and fulfilment reconciliation."
              : "Gateway reports a partial refund after payment allocation. Preserve allocation and require manual refund reconciliation."
            : preserveCaptureStatus
              ? "Capture allocation state is inconsistent. Preserve capture status and require manual refund reconciliation."
              : fullyRefunded
                ? "Gateway reports a full refund before allocation. Refund reconciliation recorded."
                : "Gateway reports a partial refund before allocation. Manual payment reconciliation required.",
        },
      });
    },
    {
      maxWait: 5000,
      timeout: 15000,
    },
  );
}

async function fetchAndRecordGatewayRefunds(
  paymentId: string,
  localPaymentId: string,
): Promise<number> {
  if (!razorpay) {
    throw new PaymentVerificationError(
      "Razorpay is unavailable for refund reconciliation.",
      "REFUND_LOOKUP_UNAVAILABLE",
    );
  }

  const pageSize = 100;
  const maximumPages = 100;
  let skip = 0;
  let recordedCount = 0;

  try {
    for (let page = 0; page < maximumPages; page += 1) {
      const response = await razorpay.payments.fetchMultipleRefund(
        paymentId,
        { count: pageSize, skip },
      );

      if (
        !response ||
        !Array.isArray(response.items) ||
        response.items.length > pageSize
      ) {
        throw new Error("Invalid refund page response.");
      }

      for (const refund of response.items) {
        if (
          !Number.isSafeInteger(refund.amount) ||
          refund.amount === undefined ||
          refund.amount <= 0
        ) {
          throw new Error("Refund amount is missing or invalid.");
        }

        if (refund.payment_id !== paymentId) throw new Error("Refund ownership mismatch.");
        const recorded = await recordVerifiedGatewayRefund({
          id: refund.id,
          payment_id: refund.payment_id,
          amount: refund.amount,
          currency: refund.currency,
          status: refund.status,
          created_at: refund.created_at,
        }, localPaymentId);

        if (isRefundBlockingAllocation(recorded)) recordedCount += 1;
      }

      if (response.items.length < pageSize) {
        return recordedCount;
      }

      skip += response.items.length;
    }

    throw new Error("Refund pagination safety limit reached.");
  } catch {
    throw new PaymentVerificationError(
      "Refund details could not be completely retrieved and recorded. Payment allocation is blocked until reconciliation succeeds.",
      "REFUND_LOOKUP_OR_RECORD_FAILED",
    );
  }
}
export async function verifyRazorpayPayment(
  input: RazorpayVerificationInput,
) {
  validateInput(input);

  if (!razorpayConfigured || !razorpay || !env.RAZORPAY_KEY_SECRET) {
    throw new PaymentVerificationError(
      "Razorpay is not configured.",
      "RAZORPAY_NOT_CONFIGURED",
    );
  }

  const paymentRecord = await prisma.payment.findUnique({
    where: {
      gatewayOrderId: input.razorpayOrderId,
    },
    select: {
      id: true,
      orderId: true,
      amountPaise: true,
      gatewayOrderId: true,
      order: { select: { totalPaise: true } },
      currency: true,
    },
  });

  if (!paymentRecord?.gatewayOrderId || paymentRecord.gatewayOrderId !== input.razorpayOrderId ||
      paymentRecord.orderId !== input.orderId ||
      paymentRecord.order.totalPaise !== paymentRecord.amountPaise) {
    throw new PaymentVerificationError(
      "Payment order was not found.",
      "PAYMENT_ORDER_NOT_FOUND",
    );
  }

  const expected = createHmac("sha256", env.RAZORPAY_KEY_SECRET)
    .update(paymentRecord.gatewayOrderId + "|" + input.razorpayPaymentId).digest();
  if (!/^[a-f0-9]{64}$/i.test(input.razorpaySignature) ||
      !timingSafeEqual(expected, Buffer.from(input.razorpaySignature, "hex"))) {
    throw new PaymentVerificationError(
      "Razorpay payment signature is invalid.",
      "INVALID_PAYMENT_SIGNATURE",
    );
  }

  const gatewayPayment = await razorpay.payments.fetch(
    input.razorpayPaymentId,
  );

  if (
    gatewayPayment.id !== input.razorpayPaymentId ||
    gatewayPayment.order_id !== paymentRecord.gatewayOrderId
  ) {
    throw new PaymentVerificationError(
      "Gateway payment does not match the expected order.",
      "GATEWAY_PAYMENT_MISMATCH",
    );
  }

  if (
    gatewayPayment.status !== "captured" ||
    gatewayPayment.captured !== true
  ) {
    throw new PaymentVerificationError(
      "Payment has not been captured.",
      "PAYMENT_NOT_CAPTURED",
    );
  }

  const gatewayAmount = gatewayPayment.amount;

  if (
    typeof gatewayAmount !== "number" || !Number.isSafeInteger(gatewayAmount) ||
    gatewayAmount <= 0 ||
    gatewayAmount !== paymentRecord.amountPaise ||
    gatewayPayment.currency !== paymentRecord.currency ||
    gatewayPayment.currency !== "INR"
  ) {
    // The signed callback and gateway lookup agree on ownership, but the
    // money cannot be allocated. Preserve a durable review flag.
    await prisma.payment.updateMany({
      where: { id: paymentRecord.id, gatewayOrderId: paymentRecord.gatewayOrderId,
        reconciliationStatus: { in: ["NOT_REQUIRED", "RESOLVED"] } },
      data: { reconciliationStatus: "PENDING_REVIEW",
        reconciliationReason: "Gateway capture amount or currency mismatch. Inspect gateway order." },
    });
    throw new PaymentVerificationError(
      "Gateway payment amount or currency does not match the stored payment.",
      "PAYMENT_AMOUNT_OR_CURRENCY_MISMATCH",
    );
  }

  const recordedCapture = await recordVerifiedPaymentCapture(
    paymentRecord.id,
    {
      id: gatewayPayment.id,
      method: gatewayPayment.method,
      order_id: gatewayPayment.order_id,
      amount: gatewayAmount,
      currency: gatewayPayment.currency,
      status: gatewayPayment.status,
      captured: gatewayPayment.captured,
      created_at: gatewayPayment.created_at,
    },
  );

  const refundedAmount = gatewayPayment.amount_refunded ?? 0;
  const refundStatus = gatewayPayment.refund_status;

  if (
    !Number.isSafeInteger(refundedAmount) ||
    refundedAmount < 0 ||
    refundedAmount > gatewayAmount
  ) {
    throw new PaymentVerificationError(
      "Gateway refund amount is invalid.",
      "INVALID_GATEWAY_REFUND_AMOUNT",
    );
  }

  const recordedRefundCount = await fetchAndRecordGatewayRefunds(
    gatewayPayment.id,
    paymentRecord.id,
  );

  if (
    recordedRefundCount > 0 ||
    refundedAmount > 0 ||
    (refundStatus != null && refundStatus !== "null")
  ) {
    const fullyRefunded =
      refundStatus === "full" ||
      refundedAmount === gatewayAmount;

    await recordRefundState(
      recordedCapture.captureId,
      paymentRecord.id,
      paymentRecord.orderId,
      fullyRefunded,
    );

    return {
      status: "REFUND_RECONCILIATION_REQUIRED" as const,
      orderId: paymentRecord.orderId,
      paymentId: paymentRecord.id,
      captureId: recordedCapture.captureId,
      gatewayPaymentId: gatewayPayment.id,
      fullyRefunded,
      orderFulfilmentDecided: false as const,
    };
  }

  try {
    const allocation = await allocateCapturedPaymentToOrder(
      recordedCapture.captureId,
    );

    return {
      status: allocation.status,
      orderId: paymentRecord.orderId,
      paymentId: paymentRecord.id,
      captureId: recordedCapture.captureId,
      gatewayPaymentId: gatewayPayment.id,
      allocation,
      capturePreserved: true as const,
    };
  } catch (error) {
    // Capture recording has already committed independently.
    // Never convert an allocation failure into a payment failure.
    return {
      status: "CAPTURE_RECORDED_ALLOCATION_RETRY_REQUIRED" as const,
      orderId: paymentRecord.orderId,
      paymentId: paymentRecord.id,
      captureId: recordedCapture.captureId,
      gatewayPaymentId: gatewayPayment.id,
      capturePreserved: true as const,
      reconciliationErrorCode: getErrorCode(error),
    };
  }
}
