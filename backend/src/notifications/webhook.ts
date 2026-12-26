import { createHmac, timingSafeEqual } from "node:crypto";
import { Router, raw, type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { digest, transition } from "./queue.js";

export function signed(body: Buffer, header: string | undefined, secret: string) {
  if (!header || !/^sha256=[a-f0-9]{64}$/.test(header) || !Buffer.isBuffer(body)) return false;
  return timingSafeEqual(
    Buffer.from(header.slice(7), "hex"),
    createHmac("sha256", secret).update(body).digest(),
  );
}
const status = z.object({
  id: z.string().min(1).max(512),
  recipient_id: z.string().regex(/^\d{8,15}$/),
  status: z.enum(["sent", "delivered", "read", "failed"]),
  biz_opaque_callback_data: z.string().max(128).optional(),
});
const payload = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.literal("messages"),
              value: z.object({
                metadata: z.object({ phone_number_id: z.string() }),
                statuses: z.array(status).max(50).optional(),
              }),
            }),
          )
          .max(10),
      }),
    )
    .max(10),
});
export async function record(tx: Prisma.TransactionClient, s: z.infer<typeof status>) {
  const n = await tx.notificationLog.findUnique({ where: { providerId: s.id } });
  if (!n) {
    // A signed callback can race the acceptance commit. Never attach it to
    // a different attempt or let an uncertain send return to the queue.
    if (s.biz_opaque_callback_data) {
      const job = await tx.notificationLog.findUnique({ where: { id: s.biz_opaque_callback_data } });
      if (job?.status === "SENDING") throw Error("Awaiting acceptance");
      if (job?.status === "REVIEW" && !job.providerId && job.recipient === digest(s.recipient_id)) {
        await transition(tx, job, "ACCEPTED", { providerId: s.id });
        return record(tx, s);
      }
    }
    return;
  }
  if (
    !n.allocationId ||
    n.recipient !== digest(s.recipient_id) ||
    s.status === "sent" ||
    n.status === "DELIVERED"
  )
    return;
  const next = s.status === "failed" ? "FAILED" : "DELIVERED";
  if (n.status !== "ACCEPTED" && !(n.status === "FAILED" && next === "DELIVERED")) return;
  await transition(tx, n, next, {}, digest(s.id + ":" + next));
}
// Status callbacks may arrive after outbound delivery has been disabled.
const callbackConfig = z.object({
  WA_PHONE_ID: z.string().regex(/^\d{6,30}$/),
  WA_APP_SECRET: z.string().min(32),
  WA_VERIFY_TOKEN: z.string().regex(/^[\w-]{32,128}$/),
});
export const webhook = Router();
webhook.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
webhook.use(rateLimit({ limit: 120, windowMs: 60000, legacyHeaders: false }));
webhook.get("/", (req, res) => {
  const c = callbackConfig.safeParse(process.env).data,
    q = req.query;
  if (
    !c ||
    q["hub.mode"] !== "subscribe" ||
    q["hub.verify_token"] !== c.WA_VERIFY_TOKEN ||
    typeof q["hub.challenge"] !== "string" ||
    !/^\d{1,100}$/.test(q["hub.challenge"])
  )
    return void res.sendStatus(403);
  res.type("text/plain").send(q["hub.challenge"]);
});
webhook.post("/", raw({ type: "application/json", limit: "64kb", inflate: false }), async (req, res) => {
  const c = callbackConfig.safeParse(process.env).data;
  if (!c || !signed(req.body, req.get("x-hub-signature-256"), c.WA_APP_SECRET))
    return void res.sendStatus(403);
  const input = payload.parse(JSON.parse(req.body.toString("utf8")));
  const entries = input.entry
    .flatMap((e) => e.changes)
    .flatMap(({ value }) =>
      value.metadata.phone_number_id === c.WA_PHONE_ID ? (value.statuses ?? []) : [],
    );
  if (entries.length > 50) return void res.sendStatus(400);
  await prisma.$transaction(async (tx) => {
    for (const s of entries) await record(tx, s);
  });
  res.sendStatus(200);
});
webhook.use(((e, _req, res, _next) => {
  res.sendStatus(e instanceof SyntaxError || e instanceof z.ZodError || e?.status === 413 ? 400 : 503);
}) satisfies ErrorRequestHandler);
