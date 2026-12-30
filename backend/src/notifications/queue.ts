import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { NotificationLog, NotificationStatus, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { eligible, include, service, type Row } from "../owner/orders.js";

type Tx = Prisma.TransactionClient;
const schema = z
  .object({
    WA_ENABLED: z.literal("true"),
    WA_VERSION: z.string().regex(/^v[1-9]\d\.0$/),
    WA_PHONE_ID: z.string().regex(/^\d{6,30}$/),
    WA_TOKEN: z.string().regex(/^[\w.-]{32,4096}$/),
    WA_TEMPLATE: z.string().regex(/^[a-z0-9_]{1,100}$/),
    WA_LANGUAGE: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/),
    WA_OWNER: z.string().regex(/^[1-9]\d{7,14}$/),
    WA_VERIFIED_OWNER: z.string(),
    WA_APPROVED_TEMPLATE: z.string(),
    WA_APP_SECRET: z.string().min(32),
    WA_VERIFY_TOKEN: z.string().regex(/^[\w-]{32,128}$/),
  })
  .refine(
    (c) =>
      c.WA_OWNER === c.WA_VERIFIED_OWNER &&
      c.WA_APPROVED_TEMPLATE === c.WA_TEMPLATE + ":" + c.WA_LANGUAGE,
  );
export type Config = z.infer<typeof schema>;
export function config(env: NodeJS.ProcessEnv = process.env) {
  if (!env.WA_ENABLED || env.WA_ENABLED === "false") return null;
  const result = schema.safeParse(env);
  if (!result.success) throw Error("Invalid notification configuration");
  return result.data;
}
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
type Outcome = { status: "ACCEPTED"; providerId: string } | { status: "FAILED" | "REVIEW" };
const clean = (s: string) => s.replace(/[^\x20-\x7e\x80-\uffff]+| +/g, " ").trim();
export async function send(c: Config, o: Row, noticeId: string, transport?: typeof fetch): Promise<Outcome> {
  // The external channel is retired. Only explicitly injected fixture transports remain.
  if (!transport || transport === fetch) return { status: "FAILED" };
  const fields = [
    o.orderNumber,
    o.items.map((i) => i.productName + " " + i.variantLabel + " x " + i.quantity).join(", "),
    String(o.subtotalPaise),
    String(o.shippingFeePaise),
    String(o.taxPaise),
    String(o.totalPaise),
    service(o),
    o.customerName,
    [o.shippingAddress1, o.shippingAddress2, o.landmark, o.city, o.state, o.pincode]
      .filter(Boolean)
      .join(", "),
  ].map(clean);
  if (fields.some((v) => !v) || fields.join("").length > 900) return { status: "FAILED" };
  try {
    const response = await transport(
      "https://graph.facebook.com/" + c.WA_VERSION + "/" + c.WA_PHONE_ID + "/messages",
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + c.WA_TOKEN },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: c.WA_OWNER,
          type: "template",
          biz_opaque_callback_data: noticeId,
          template: {
            name: c.WA_TEMPLATE,
            language: { code: c.WA_LANGUAGE },
            components: [{ type: "body", parameters: fields.map((text) => ({ type: "text", text })) }],
          },
        }),
      },
    );
    const body = (await response.json()) as any;
    if (
      response.ok &&
      !body?.error &&
      Array.isArray(body?.messages) &&
      body.messages.length === 1 &&
      typeof body.messages[0].id === "string" &&
      /^wamid\.[\w+/=-]{1,490}$/.test(body.messages[0].id)
    )
      return { status: "ACCEPTED", providerId: body.messages[0].id };
    // Only explicit pre-acceptance rejections are safe to retry.
    if (
      [400, 401, 403, 429].includes(response.status) &&
      body?.messages === undefined &&
      [100, 190, 130429, 132000, 132001].includes(body?.error?.code)
    )
      return { status: "FAILED" };
  } catch {
    /* Never propagate a response body, request, address or token. */
  }
  return { status: "REVIEW" };
}

export class StaleNotice extends Error {}
export async function transition(
  tx: Tx,
  n: NotificationLog,
  status: NotificationStatus,
  patch: Prisma.NotificationLogUncheckedUpdateInput = {},
  dedupe?: string,
) {
  const version = n.version + 1;
  const changed = await tx.notificationLog.updateMany({
    where: { id: n.id, status: n.status, version: n.version, lease: n.lease },
    data: { status, version, lease: null, leaseUntil: null, ...patch },
  });
  if (!changed.count) throw new StaleNotice();
  await tx.noticeEvent.create({ data: { noticeId: n.id, version, status, dedupe } });
}

export async function enqueue(tx: Tx) {
  const due = await tx.$queryRaw<{ id: string; orderId: string }[]>`
 SELECT "id","orderId" FROM "OrderPaymentAllocation" WHERE "paidNoticePending"
 ORDER BY "allocatedAt","id" LIMIT 20 FOR UPDATE SKIP LOCKED`;
  for (const a of due) {
    await tx.notificationLog.create({
      data: {
        orderId: a.orderId,
        allocationId: a.id,
        channel: "WHATSAPP",
        recipient: "OWNER",
        template: "PAID_ORDER",
        events: { create: { version: 1, status: "PENDING" } },
      },
    });
    await tx.orderPaymentAllocation.update({ where: { id: a.id }, data: { paidNoticePending: false } });
  }
  return due.length;
}
export async function claim(tx: Tx) {
  const [n] = await tx.$queryRaw<NotificationLog[]>`SELECT * FROM "NotificationLog"
 WHERE "allocationId" IS NOT NULL AND (("status"='PENDING' AND "nextAttempt"<=clock_timestamp())
 OR ("status" IN ('CLAIMED','SENDING') AND "leaseUntil"<=clock_timestamp())
 OR ("status"='FAILED' AND "error"='REJECTED' AND "providerId" IS NULL AND "attempts"<3 AND "nextAttempt"<=clock_timestamp()))
 ORDER BY "nextAttempt","id" LIMIT 1 FOR UPDATE SKIP LOCKED`;
  if (!n) return null;
  if (n.status === "SENDING") {
    await transition(tx, n, "REVIEW", { error: "AMBIGUOUS" });
    return { recovered: true } as const;
  }
  if (n.status === "FAILED") {
    if (n.providerId || n.error !== "REJECTED") return null;
    await transition(tx, n, "PENDING");
    return { recovered: true } as const;
  }
  const lease = randomUUID();
  await transition(tx, n, "CLAIMED", { lease, leaseUntil: new Date(Date.now() + 60000) });
  return { id: n.id, lease, orderId: n.orderId! };
}
export async function lockOrder(tx: Tx, orderId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id"=${orderId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "orderId"=${orderId} ORDER BY "id" FOR UPDATE`;
  return tx.order.findUnique({ where: { id: orderId }, include });
}
export async function prepare(tx: Tx, job: { id: string; orderId: string; lease: string }, c: Config) {
  const order = await lockOrder(tx, job.orderId);
  const n = await tx.notificationLog.findUnique({
    where: { id: job.id },
    include: { allocation: true },
  });
  if (
    !n ||
    n.status !== "CLAIMED" ||
    n.lease !== job.lease ||
    !n.leaseUntil ||
    n.leaseUntil <= new Date()
  )
    return;
  if (
    !order ||
    !eligible(order) ||
    n.allocation?.orderId !== order.id ||
    n.allocation.paymentCaptureId !== order.paymentAllocation?.paymentCaptureId
  ) {
    await transition(tx, n, "REVIEW", { error: "PAYMENT_BLOCKED" });
    return;
  }
  await transition(tx, n, "SENDING", {
    lease: n.lease,
    leaseUntil: new Date(Date.now() + 60000),
    error: null,
    attempts: { increment: 1 },
    recipient: digest(c.WA_OWNER),
    template: c.WA_APPROVED_TEMPLATE,
  });
  return order;
}
export async function batch(c: Config | null, signal: AbortSignal) {
  if (signal.aborted) return;
  await prisma.$transaction(enqueue);
  if (!c) return;
  for (let i = 0; i < 10 && !signal.aborted; i++) {
    const job = await prisma.$transaction(claim);
    if (!job) break;
    if ("recovered" in job || signal.aborted) continue;
    const order = await prisma.$transaction((tx) => prepare(tx, job, c));
    if (!order) continue;
    const result = await send(c, order, job.id);
    await prisma.$transaction(async (tx) => {
      const n = await tx.notificationLog.findUniqueOrThrow({ where: { id: job.id } });
      if (n.status !== "SENDING" || n.lease !== job.lease) return;
      await transition(
        tx,
        n,
        result.status,
        result.status === "ACCEPTED"
          ? { providerId: result.providerId }
          : {
              error: result.status === "FAILED" ? "REJECTED" : "AMBIGUOUS",
              nextAttempt: new Date(Date.now() + 60000 * 2 ** Math.min(n.attempts, 6)),
            },
      );
    });
  }
}
