import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { subscribeInbox, inboxChanged } from "../notifications/inbox-events.js";
import { snapshot } from "./finance.js";

// A webhook worker may commit outside the API process. Share one indexed
// lookup across all open streams, and stop it when the last stream closes.
let subscribers = 0;
let watcher: ReturnType<typeof setInterval> | undefined;
function watchWorkerCommits() {
  if (++subscribers > 1) return;
  let latest: string | null | undefined;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const row = await prisma.notificationLog.findFirst({
        where: { allocationId: { not: null } },
        orderBy: [{createdAt:"desc"},{id:"desc"}], select:{id:true},
      });
      const id = row?.id ?? null;
      if (latest !== undefined && latest !== id) inboxChanged();
      latest = id;
    } catch {
      // Reconnect and browser polling independently reconcile the durable log.
    } finally { busy = false; }
  };
  void check();
  watcher = setInterval(check, 2000);
}

export const inbox = Router();
const path = "/notifications/inbox";
const pageSize = 15;
const pageQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(100000).default(1) });
const change = z.strictObject({ id: z.string().regex(/^[\w-]{1,160}$/), read: z.boolean() });
type Entry = { id: string; orderNumber: string; totalPaise: number; paidAt: Date; read: boolean };

inbox.get(path, async (req, res) => {
  const { page } = pageQuery.parse(req.query);
  const owner: string = res.locals.owner.ownerId;
  const data = await snapshot(async tx => {
    const [summary] = await tx.$queryRaw<{unread: number; latest: string | null}[]>`
      SELECT count(*) FILTER (WHERE r."noticeId" IS NULL)::int AS unread,
        (SELECT id FROM "NotificationLog" WHERE "allocationId" IS NOT NULL
          ORDER BY "createdAt" DESC, id DESC LIMIT 1) AS latest
      FROM "NotificationLog" n LEFT JOIN "NoticeRead" r
        ON r."noticeId" = n.id AND r."adminId" = ${owner}
      WHERE n."allocationId" IS NOT NULL`;
    const rows = await tx.$queryRaw<Entry[]>`
      SELECT n.id, o."orderNumber", o."totalPaise", a."allocatedAt" AS "paidAt",
             r."noticeId" IS NOT NULL AS read
      FROM "NotificationLog" n JOIN "OrderPaymentAllocation" a ON a.id = n."allocationId"
      JOIN "Order" o ON o.id = a."orderId"
      LEFT JOIN "NoticeRead" r ON r."noticeId" = n.id AND r."adminId" = ${owner}
      ORDER BY n."createdAt" DESC, n.id DESC LIMIT ${pageSize + 1} OFFSET ${(page-1)*pageSize}`;
    return { ...summary, items: rows.slice(0,pageSize), more: rows.length > pageSize };
  });
  res.json(data);
});

inbox.post(path, async (req, res) => {
  const { id, read } = change.parse(req.body);
  const owner: string = res.locals.owner.ownerId;
  const notice = await prisma.notificationLog.findFirst({
    where: { id, allocationId: { not: null } }, select: { id: true },
  });
  if (!notice) return void res.status(404).json({status:404});
  if (read) {
    await prisma.$executeRaw`INSERT INTO "NoticeRead" ("noticeId","adminId")
      VALUES (${id},${owner}) ON CONFLICT DO NOTHING`;
  } else {
    await prisma.$executeRaw`DELETE FROM "NoticeRead" WHERE "noticeId"=${id} AND "adminId"=${owner}`;
  }
  inboxChanged(owner);
  res.json({ id, read });
});

inbox.get(path + "/stream", (req, res) => {
  z.strictObject({}).parse(req.query);
  res.set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
  res.write("retry: 5000\nevent: ready\ndata: {}\n\n");
  // Short connections reauthenticate on reconnect. No order data travels on this stream.
  watchWorkerCommits();
  const unsubscribe = subscribeInbox(owner => {
    if (owner && owner !== res.locals.owner.ownerId) return;
    if (!res.destroyed && !res.writableEnded)
      res.write("event: " + (owner ? "read" : "paid") + "\ndata: {}\n\n");
  });
  const duration = Math.min(45000, res.locals.owner.expiresAt - Date.now());
  const timeout = setTimeout(() => res.end(), Math.max(1,duration));
  res.on("close", () => {
    clearTimeout(timeout);
    unsubscribe();
    if (--subscribers === 0) clearInterval(watcher);
  });
});
