import { defaultFreeServices, freeAbovePaise, shippingPolicy } from "../services/shipping-policy.js";
import { z } from "zod";
import { Router, type ErrorRequestHandler } from "express";
import { prisma } from "../config/prisma.js";

const text = (length: number) =>
  z
    .string()
    .trim()
    .max(length)
    .regex(/^[\t\r\n\x20-\x7e\x80-\uffff]*$/).regex(/^[^<>]*$/)
    .refine((v) => !/(?:javascript|data|vbscript)\s*:/i.test(v));
const profile = (host: string) =>
  z
    .string()
    .max(250)
    .refine((v) => {
      try {
        const u = new URL(v);
        return (
          u.protocol === "https:" &&
          [host, "www." + host].includes(u.hostname) &&
          !u.port &&
          !u.username &&
          !u.password &&
          !u.search &&
          !u.hash &&
          /^\/@?[\w.-]+\/?$/.test(u.pathname) &&
          u.href === v
        );
      } catch {
        return false;
      }
    });
export const preferences = z.strictObject({
  store: text(100).refine(Boolean),
  business: text(150),
  address: text(500),
  email: z.union([z.literal(""), z.email().max(254)]),
  phone: z.string().regex(/^(?:\+?\d{7,15})?$/),
  instagram: profile("instagram.com"),
  youtube: profile("youtube.com"),
  stock: z.enum(["All variants", "Low and out of stock"]),
  policy: text(2000),
  title: text(100).refine(Boolean),
  description: text(320),
  homepage: text(2000).optional(),
});
const initial = {
  store: "Mana Nela Siri",
  business: "",
  address: "",
  email: "",
  phone: "",
  instagram: "https://www.instagram.com/mananelasiri/",
  youtube: "https://youtube.com/@mananelasiri",
  stock: "All variants",
  policy: "",
  title: "Mana Nela Siri",
  description: "",
  homepage: "",
};
const policies = {
  checkout: "guest",
  otp: false,
  payment: "online",
  cod: false,
  emi: false,
  promotions: false,
  freeAbovePaise,
  dispatch: "India Post counter",
  services: ["standard", "express"],
  pickup: false,
  voluntaryReturns: false,
  exchanges: false,
  statutoryRemedies: true,
};
export function publish(value: unknown) {
  const { store, email, phone, instagram, youtube, title, description, homepage } =
    preferences.parse(value);
  const policy = shippingPolicy();
  const freeServices = policy ? policy.freeServices ?? defaultFreeServices : [];
  return { store, email, phone, instagram, youtube, title, description, homepage,
    policies: { ...policies, freeShipping: freeServices.length > 0, freeServices } };
}
const where = { id: 1 };
async function read() {
  const row = await prisma.businessSettings.findUnique({ where });
  return { revision: row?.revision ?? 0, data: preferences.parse(row?.content ?? initial) };
}
export const settings = Router();
settings.get("/settings", async (req, res) => {
  z.strictObject({}).parse(req.query);
  res.json(await read());
});
settings.post("/settings", async (req, res) => {
  z.strictObject({}).parse(req.query);
  const { revision, data } = z
    .strictObject({ revision: z.int32().nonnegative(), data: preferences })
    .parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.businessSettings.findUnique({ where });
    if ((current?.revision ?? 0) !== revision) return null;
    const content = {
      ...data,
      homepage: data.homepage ?? preferences.parse(current?.content ?? initial).homepage ?? "",
    };
    if (!current) await tx.businessSettings.create({ data: { id: 1, content } });
    else if (
      !(
        await tx.businessSettings.updateMany({
          where: { id: 1, revision },
          data: { content, revision: { increment: 1 } },
        })
      ).count
    )
      return null;
    await tx.auditLog.create({
      data: {
        adminId: res.locals.owner.ownerId,
        entityType: "BusinessSettings",
        entityId: "1",
        action: "SETTINGS_UPDATED",
        metadata: { revision: revision + 1 },
      },
    });
    return { revision: revision + 1, data: content };
  });
  if (!result) return void res.status(409).json({ status: 409 });
  res.json(result);
});
export const publicSettings = Router();
publicSettings.get("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (Object.keys(req.query).length) return void res.status(400).json({ success: false });
  res.json({ success: true, data: publish((await read()).data) });
});
publicSettings.use(((_e, _req, res, _next) => {
  res.status(503).json({ success: false });
}) satisfies ErrorRequestHandler);
