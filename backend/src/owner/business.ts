import { Router, type ErrorRequestHandler } from "express";
import { NotificationStatus, type Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { eligible } from "./orders.js";
import { digest, lockOrder, transition, StaleNotice } from "../notifications/queue.js";
import {
  finance,
  accounts,
  identifier,
  paging,
  bounds,
  snapshot,
  TooLarge,
  range,
  windowOf,
} from "./finance.js";
import { settings } from "./settings.js";

export const business = Router();
business.use(settings);
business.use(finance);

const auditQuery = paging.extend({
  action: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,79}$/)
    .optional(),
  entityType: identifier.optional(),
  entityId: identifier.optional(),
  adminId: identifier.optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});
business.get("/audit", async (req, res) => {
  const { page, limit, action, entityType, entityId, adminId, from, to } = auditQuery.parse(req.query);
  const createdAt =
    from === undefined && to === undefined ? undefined : windowOf(range.parse({ from, to }));
  // Never include arbitrary metadata, credentials or joined user profiles.
  const rows = await prisma.auditLog.findMany({
    where: { action, entityType, entityId, adminId, createdAt },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, createdAt: true, adminId: true, action: true, entityType: true, entityId: true },
    skip: (page - 1) * limit,
    take: limit + 1,
  });
  res.json({ page, limit, nextPage: rows.length > limit ? page + 1 : null, data: rows.slice(0, limit) });
});

const query = paging.extend({
  status: z.enum(NotificationStatus).optional(),
  view: z.enum(["history", "adapter"]).default("history"),
});
const retry = z.strictObject({ orderId: identifier, version: z.int().positive(), key: identifier });
type Tx = Prisma.TransactionClient;
const events = { orderBy: { version: "asc" }, select: { status: true, createdAt: true } } as const;
export function history(rows: { status: NotificationStatus; createdAt: Date }[]) {
  const names = {
    PENDING: "Queued",
    ACCEPTED: "Sent",
    DELIVERED: "Delivered",
    FAILED: "Failed",
  } as const;
  return rows.flatMap((e, i) => {
    const next = rows[i + 1]?.status;
    // Preserve full states on the history endpoint. Collapse only superseded
    // intermediate statuses for the frontend's four-state timeline.
    if (
      (e.status === "REVIEW" && next === "ACCEPTED") ||
      (e.status === "FAILED" && next === "DELIVERED")
    )
      return [];
    return e.status === "REVIEW"
      ? [{ state: "Failed", at: e.createdAt }]
      : Object.hasOwn(names, e.status)
        ? [{ state: names[e.status as keyof typeof names], at: e.createdAt }]
        : [];
  });
}
async function messages(tx: Tx, page: z.infer<typeof query>) {
  const orders = (await accounts(tx, page)).filter(eligible);
  const notices = await tx.notificationLog.findMany({
    where: {
      allocationId: { not: null },
      orderId: { in: orders.map((o) => o.id) },
      status: page.status,
    },
    select: { orderId: true, events, status: true },
  });
  return notices.flatMap((n) => {
    const o = orders.find((o) => o.id === n.orderId);
    if (!o) return [];
    const payment = o.payments[0],
      c = payment.captures[0],
      log = history(n.events);
    if (
      n.status === "REVIEW" ||
      !log.length ||
      log[0].at < c.gatewayCreatedAt ||
      !/^pay_\w+$/.test(c.gatewayPaymentId) ||
      !/^order_\w+$/.test(payment.gatewayOrderId ?? "")
    )
      return [];
    return [{ orderId: o.orderNumber, paymentId: c.gatewayPaymentId, history: log, status: n.status }];
  });
}
function retryable(n: {
  status: NotificationStatus;
  error: string | null;
  providerId: string | null;
  attempts: number;
}) {
  return (
    !n.providerId &&
    n.attempts < 10 &&
    ((n.status === "FAILED" && n.error === "REJECTED") ||
      (n.status === "REVIEW" && n.error === "PAYMENT_BLOCKED"))
  );
}
business.get("/notifications", async (req, res) => {
  const page = query.parse(req.query);
  if (page.view === "adapter")
    return void res.json({ status: 200, data: await snapshot((tx) => messages(tx, page)) });
  const rows = await snapshot((tx) =>
    tx.notificationLog.findMany({
      where: { allocationId: { not: null }, status: page.status },
      ...bounds(page),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        order: { select: { orderNumber: true } },
        providerId: true,
        error: true,
        attempts: true,
        status: true,
        createdAt: true,
        events,
      },
    }),
  );
  res.json({
    status: 200,
    data: rows.map((n) => ({
      id: n.id,
      orderId: n.order?.orderNumber,
      attempts: n.attempts,
      status: n.status,
      createdAt: n.createdAt,
      events: n.events,
      retryable: retryable(n),
      version: history(n.events).length,
    })),
  });
});
class Conflict extends Error {}
export async function requeue(tx: Tx, input: z.infer<typeof retry>, actor: string) {
  const ref = await tx.order.findUnique({ where: { orderNumber: input.orderId }, select: { id: true } });
  if (!ref) throw new Conflict();
  const o = await lockOrder(tx, ref.id);
  if (!o || !eligible(o)) throw new Conflict();
  const n = await tx.notificationLog.findFirst({
    where: { orderId: o.id, allocationId: { not: null } },
    include: { events, allocation: true },
  });
  if (!n || n.allocation?.paymentCaptureId !== o.paymentAllocation?.paymentCaptureId)
    throw new Conflict();
  const dedupe = "retry-" + digest(actor + ":" + input.key);
  const previous = await tx.noticeEvent.findUnique({ where: { dedupe } });
  if (previous) {
    if (
      previous.noticeId !== n.id ||
      history(n.events.slice(0, previous.version - 1)).length !== input.version
    )
      throw new Conflict();
    return;
  }
  if (!retryable(n) || input.version !== history(n.events).length) throw new Conflict();
  await transition(tx, n, "PENDING", { error: null, nextAttempt: new Date() }, dedupe);
  await tx.auditLog.create({
    data: { adminId: actor, action: "NOTICE_RETRY", entityType: "NotificationLog", entityId: n.id },
  });
}
business.post("/notifications/retry", async (req, res) => {
  const page = query.parse(req.query);
  const input = retry.parse(req.body);
  const data = await prisma.$transaction(async (tx) => {
    await requeue(tx, input, res.locals.owner.ownerId);
    return messages(tx, { ...page, status: undefined });
  });
  res.json({ status: 200, data });
});
business.use(((e, _req, res, next) => {
  const code =
    e instanceof z.ZodError
      ? 400
      : e instanceof TooLarge
        ? 413
        : e instanceof Conflict || e instanceof StaleNotice || ["P2002", "P2034"].includes(e?.code)
          ? 409
          : 0;
  if (!code) return next(e);
  res.status(code).json({ status: code });
}) satisfies ErrorRequestHandler);
