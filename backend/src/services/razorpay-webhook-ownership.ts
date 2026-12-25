import { prisma } from "../config/prisma.js";

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function identifier(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function webhookEntity(body: unknown, key: "payment" | "refund") {
  const envelope = object(body);
  const payload = envelope && "payload" in envelope ? object(envelope.payload) : envelope;
  return object(object(payload?.[key])?.entity);
}

// A missing mapping can be a race with order creation or capture recording.
// Only unsupported event types may bypass the retry path.
export async function resolveWebhookOwnership(eventType: string, body: unknown) {
  const payment = eventType === "payment.captured" || eventType === "payment.failed";
  if (!payment && !["refund.created", "refund.processed", "refund.failed"].includes(eventType)) {
    return { status: "unsupported" } as const;
  }

  const entity = webhookEntity(body, payment ? "payment" : "refund");
  const gatewayPaymentId = identifier(payment ? entity?.id : entity?.payment_id);
  const gatewayOrderId = identifier(entity?.order_id);
  const unresolved = { status: "unresolved" } as const;
  if (!gatewayPaymentId || !identifier(entity?.id)) return unresolved;

  try {
    const capture = await prisma.paymentCapture.findUnique({
      where: { gatewayPaymentId },
      select: { paymentId: true, payment: { select: { gatewayOrderId: true } } },
    });
    if (capture) {
      if (gatewayOrderId && capture.payment.gatewayOrderId !== gatewayOrderId) {
        return unresolved;
      }
      return { status: "local", paymentId: capture.paymentId } as const;
    }
    // Refund recording requires a capture. Multiple payment attempts may
    // legitimately share an order, including before the first capture.
    if (!payment || !gatewayOrderId) return unresolved;
    const record = await prisma.payment.findUnique({
      where: { gatewayOrderId },
      select: { id: true },
    });
    return record ? { status: "local", paymentId: record.id } as const : unresolved;
  } catch {
    return { status: "lookup_failed" } as const;
  }
}
