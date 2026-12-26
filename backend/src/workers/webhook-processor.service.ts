import { prisma } from "../config/prisma.js";
import { resolveWebhookOwnership, webhookEntity } from "../services/razorpay-webhook-ownership.js";
import { isRefundBlockingAllocation } from "./webhook-refund-policy.js";
import { razorpay, razorpayConfigured } from "../config/razorpay.js";

import {
  recordVerifiedPaymentCapture,
  type VerifiedGatewayCapture,
} from "../services/payment-capture.service.js";

import {
  allocateCapturedPaymentToOrder,
} from "../services/payment-allocation.service.js";

import {
  recordVerifiedGatewayRefund,
  type VerifiedGatewayRefund,
} from "../services/refund.service.js";

type JsonObject = Record<string, unknown>;

export class WebhookProcessorError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "WebhookProcessorError";
  }
}

function getGatewayEntity(
  payload: unknown,
  key: "payment" | "refund",
): JsonObject {
  const entity = webhookEntity(payload, key);
  if (!entity) {
    throw new WebhookProcessorError(
      `Webhook ${key} entity is missing.`,
      "WEBHOOK_ENTITY_MISSING",
    );
  }

  return entity;
}

function requiredString(
  value: unknown,
  field: string,
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new WebhookProcessorError(
      `Webhook ${field} is missing or invalid.`,
      "INVALID_WEBHOOK_ENTITY",
    );
  }

  return value.trim();
}

interface GatewayPaymentResponse {
  id: string;
  order_id: string;
  amount: number | string;
  currency: string;
  status: string;
  captured: boolean;
  created_at: number;
  amount_refunded?: number;
  refund_status?: string;
}

interface GatewayRefundResponse {
  id: string;
  payment_id: string;
  amount?: number;
  currency: string;
  status: "pending" | "processed" | "failed";
  created_at: number;
}

function requireGatewayAmount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new WebhookProcessorError(
      `Razorpay ${field} is invalid.`,
      "INVALID_GATEWAY_AMOUNT",
    );
  }
  return value;
}
function toVerifiedCapture(
  payment: GatewayPaymentResponse,
): VerifiedGatewayCapture {
  return {
    id: payment.id,
    order_id: payment.order_id,
    amount: requireGatewayAmount(payment.amount, "payment amount"),
    currency: payment.currency,
    status: payment.status,
    captured: payment.captured,
    created_at: payment.created_at,
  };
}

function toVerifiedRefund(
  refund: GatewayRefundResponse,
): VerifiedGatewayRefund {
  return {
    id: refund.id,
    payment_id: refund.payment_id,
    amount: requireGatewayAmount(refund.amount, "refund amount"),
    currency: refund.currency,
    status: refund.status,
    created_at: refund.created_at,
  };
}

async function recordAllGatewayRefunds(
  paymentId: string,
  localPaymentId: string,
): Promise<boolean> {
  if (!razorpay) {
    throw new WebhookProcessorError(
      "Razorpay is unavailable for refund reconciliation.",
      "RAZORPAY_NOT_CONFIGURED",
    );
  }

  const pageSize = 100;
  const maximumPages = 100;
  let skip = 0;
  let hasBlockingRefund = false;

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
      throw new WebhookProcessorError(
        "Razorpay returned an invalid refund page.",
        "INVALID_REFUND_RESPONSE",
      );
    }

    for (const refund of response.items) {
      if (refund.payment_id !== paymentId) {
        throw new WebhookProcessorError(
          "Refund payment association does not match.",
          "REFUND_PAYMENT_MISMATCH",
        );
      }

      const recordedRefund = await recordVerifiedGatewayRefund(
        toVerifiedRefund(refund),
        localPaymentId,
      );

      if (isRefundBlockingAllocation(recordedRefund)) {
        hasBlockingRefund = true;
      }
    }

    if (response.items.length < pageSize) {
      return hasBlockingRefund;
    }

    skip += response.items.length;
  }

  throw new WebhookProcessorError(
    "Refund pagination safety limit reached.",
    "REFUND_PAGINATION_LIMIT",
  );
}
async function processCapturedPayment(
  gatewayPaymentId: string,
  localPaymentId: string,
): Promise<void> {
  if (!razorpayConfigured || !razorpay) {
    throw new WebhookProcessorError(
      "Razorpay is not configured.",
      "RAZORPAY_NOT_CONFIGURED",
    );
  }

  const gatewayPayment = await razorpay.payments.fetch(gatewayPaymentId);

  if (gatewayPayment.id !== gatewayPaymentId) {
    throw new WebhookProcessorError(
      "Razorpay payment identity does not match.",
      "PAYMENT_IDENTITY_MISMATCH",
    );
  }

  if (
    gatewayPayment.status !== "captured" ||
    gatewayPayment.captured !== true
  ) {
    throw new WebhookProcessorError(
      "Razorpay has not confirmed this payment as captured.",
      "PAYMENT_NOT_CAPTURED",
    );
  }

  const paymentRecord = await prisma.payment.findUnique({
    where: {
      gatewayOrderId: gatewayPayment.order_id,
    },
    select: {
      id: true,
      amountPaise: true,
      currency: true,
      gatewayOrderId: true,
    },
  });

  if (!paymentRecord) {
    throw new WebhookProcessorError(
      "Matching internal payment record was not found.",
      "INTERNAL_PAYMENT_NOT_FOUND",
    );
  }

  if (
    paymentRecord.id !== localPaymentId ||
    paymentRecord.gatewayOrderId !== gatewayPayment.order_id ||
    paymentRecord.amountPaise !== gatewayPayment.amount ||
    paymentRecord.currency !== gatewayPayment.currency
  ) {
    throw new WebhookProcessorError(
      "Gateway payment does not match the internal payment.",
      "PAYMENT_FINANCIAL_MISMATCH",
    );
  }

  const capture = await recordVerifiedPaymentCapture(
    paymentRecord.id,
    toVerifiedCapture(gatewayPayment),
  );

  const hasBlockingRefund = await recordAllGatewayRefunds(
    gatewayPayment.id,
    localPaymentId,
  );

  if (
    hasBlockingRefund ||
    (gatewayPayment.amount_refunded ?? 0) > 0 ||
    gatewayPayment.refund_status === "partial" ||
    gatewayPayment.refund_status === "full"
  ) {
    return;
  }

  await allocateCapturedPaymentToOrder(capture.captureId);
}

async function processPaymentEvent(
  eventType: string,
  payload: unknown,
  localPaymentId: string,
): Promise<void> {
  if (!razorpayConfigured || !razorpay) {
    throw new WebhookProcessorError(
      "Razorpay is not configured.",
      "RAZORPAY_NOT_CONFIGURED",
    );
  }

  const entity = getGatewayEntity(payload, "payment");
  const gatewayPaymentId = requiredString(entity.id, "payment.id");

  const gatewayPayment = await razorpay.payments.fetch(
    gatewayPaymentId,
  );

  if (gatewayPayment.id !== gatewayPaymentId) {
    throw new WebhookProcessorError(
      "Razorpay payment identity does not match.",
      "PAYMENT_IDENTITY_MISMATCH",
    );
  }

  if (
    eventType === "payment.failed" &&
    gatewayPayment.status === "failed"
  ) {
    // A failed Razorpay payment attempt does not necessarily mean
    // the internal payment attempt is finished. The customer may
    // retry against the same Razorpay order.
    // Do not mark the internal Payment record FAILED here.
    return;
  }

  if (
    gatewayPayment.status === "captured" &&
    gatewayPayment.captured === true
  ) {
    await processCapturedPayment(gatewayPaymentId, localPaymentId);
    return;
  }

  if (eventType === "payment.failed") {
    // A stale failure notification must not overwrite newer gateway state.
    return;
  }

  throw new WebhookProcessorError(
    "Razorpay has not confirmed the captured payment state.",
    "PAYMENT_NOT_CAPTURED",
  );
}

async function processRefundEvent(
  payload: unknown,
  localPaymentId: string,
): Promise<void> {
  if (!razorpayConfigured || !razorpay) {
    throw new WebhookProcessorError(
      "Razorpay is not configured.",
      "RAZORPAY_NOT_CONFIGURED",
    );
  }

  const entity = getGatewayEntity(payload, "refund");
  const refundId = requiredString(entity.id, "refund.id");
  const paymentId = requiredString(
    entity.payment_id,
    "refund.payment_id",
  );

  const refund = await razorpay.refunds.fetch(refundId, {
    payment_id: paymentId,
  });

  if (
    refund.id !== refundId ||
    refund.payment_id !== paymentId
  ) {
    throw new WebhookProcessorError(
      "Razorpay refund identity does not match.",
      "REFUND_IDENTITY_MISMATCH",
    );
  }

  const recordedRefund = await recordVerifiedGatewayRefund(
    toVerifiedRefund(refund),
    localPaymentId,
  );

  if (recordedRefund.gatewayStatus === "FAILED") {
    await processCapturedPayment(paymentId, localPaymentId);
  }
}

/**
 * Processes a persisted Razorpay webhook event.
 *
 * This service deliberately does not claim or update webhook leases.
 * The dedicated worker owns event claiming, retries and completion.
 */
export async function processRazorpayWebhookEvent(
  eventId: string,
): Promise<{ eventType: string; outcome: "PROCESSED" | "IGNORED" }> {
  if (!eventId.trim()) {
    throw new WebhookProcessorError(
      "Webhook event ID is required.",
      "INVALID_EVENT_ID",
    );
  }

  const event = await prisma.webhookEvent.findUnique({
    where: { id: eventId },
    select: {
      id: true,
      provider: true,
      eventType: true,
      payload: true,
    },
  });

  if (!event) {
    throw new WebhookProcessorError(
      "Webhook event was not found.",
      "WEBHOOK_EVENT_NOT_FOUND",
    );
  }

  if (event.provider !== "RAZORPAY") {
    throw new WebhookProcessorError(
      "Unsupported webhook provider.",
      "UNSUPPORTED_WEBHOOK_PROVIDER",
    );
  }

  const ownership = await resolveWebhookOwnership(event.eventType, event.payload);
  if (ownership.status === "unsupported") {
    return { eventType: event.eventType, outcome: "IGNORED" };
  }
  if (ownership.status !== "local") {
    const failed = ownership.status === "lookup_failed";
    throw new WebhookProcessorError(
      failed ? "Webhook ownership lookup failed." : "Webhook ownership unresolved.",
      failed ? "OWNERSHIP_LOOKUP_FAILED" : "OWNERSHIP_UNRESOLVED",
    );
  }

  switch (event.eventType) {
    case "payment.captured":
    case "payment.failed":
      await processPaymentEvent(event.eventType, event.payload, ownership.paymentId);
      return {
        eventType: event.eventType,
        outcome: "PROCESSED",
      };

    case "refund.created":
    case "refund.processed":
    case "refund.failed":
      await processRefundEvent(event.payload, ownership.paymentId);
      return {
        eventType: event.eventType,
        outcome: "PROCESSED",
      };

    default:
      return {
        eventType: event.eventType,
        outcome: "IGNORED",
      };
  }
}
