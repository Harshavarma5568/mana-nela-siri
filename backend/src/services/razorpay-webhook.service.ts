import Razorpay from "razorpay";
import { Prisma } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { minimizeWebhookPayload, resolveWebhookOwnership } from "./razorpay-webhook-ownership.js";

export class RazorpayWebhookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RazorpayWebhookError";
  }
}

export type WebhookReceiptResult = {
  eventId: string;
  eventType: string;
  duplicate: boolean;
  processingStatus: string;
};

export async function receiveRazorpayWebhook(
  rawBody: Buffer,
  signature: string | undefined,
  providerEventId: string | undefined
): Promise<WebhookReceiptResult> {
  const secret = env.RAZORPAY_WEBHOOK_SECRET;

  if (!secret?.trim()) {
    throw new RazorpayWebhookError("Webhook verification is not configured.");
  }

  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    throw new RazorpayWebhookError("Webhook request body is missing.");
  }

  if (!signature?.trim()) {
    throw new RazorpayWebhookError("Webhook signature is missing.");
  }

  const eventId = providerEventId;

  if (typeof eventId !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(eventId)) {
    throw new RazorpayWebhookError("Webhook event ID is invalid.");
  }

  let signatureValid = false;

  try {
    signatureValid = Razorpay.validateWebhookSignature(
      rawBody.toString("utf8"),
      signature,
      secret
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw new RazorpayWebhookError("Webhook signature verification failed.");
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new RazorpayWebhookError("Webhook body is not valid JSON.");
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new RazorpayWebhookError("Webhook payload must be a JSON object.");
  }

  const eventType = (payload as Record<string, unknown>).event;

  if (typeof eventType !== "string" || !/^[a-z][a-z0-9_.-]{0,254}$/.test(eventType)) {
    throw new RazorpayWebhookError("Webhook event type is invalid.");
  }

  const minimized = minimizeWebhookPayload(eventType, payload);
  if (!minimized) {
    throw new RazorpayWebhookError("Webhook entity identifier is invalid.");
  }

  // Persist uncertain deliveries in the same deduplicated retry queue.
  const ownership = await resolveWebhookOwnership(eventType, minimized);
  try {
    const event = await prisma.webhookEvent.create({
      data: {
        provider: "RAZORPAY",
        providerEventId: eventId,
        eventType,
        payload: minimized,
        processingStatus: "RECEIVED",
        processingError: ownership.status === "lookup_failed"
          ? "Webhook ownership lookup failed."
          : ownership.status === "unresolved" ? "Webhook ownership unresolved." : null
      },
      select: {
        id: true,
        eventType: true,
        processingStatus: true
      }
    });

    return {
      eventId: event.id,
      eventType: event.eventType,
      duplicate: false,
      processingStatus: event.processingStatus
    };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existing = await prisma.webhookEvent.findUnique({
        where: { providerEventId: eventId },
        select: {
          id: true,
          eventType: true,
          processingStatus: true
        }
      });

      if (existing) {
        return {
          eventId: existing.id,
          eventType: existing.eventType,
          duplicate: true,
          processingStatus: existing.processingStatus
        };
      }
    }

    throw error;
  }
}
