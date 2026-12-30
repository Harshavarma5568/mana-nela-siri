import { createHash } from "node:crypto";
import { OrderStatus, Prisma } from "@prisma/client";
import { Router, json, type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { rates } from "../services/shipping-policy.js";
import { hasPaymentAccess } from "../services/payment-access.js";
import { historyExpiry, issueHistory } from "../services/order-access.js";

type Tx = Prisma.TransactionClient;
const stages = [
  "awaiting_packing",
  "packing",
  "ready_for_dispatch",
  "dispatched",
  "in_transit",
  "delivered",
] as const;
const orderStates = ["CONFIRMED", "PROCESSING", "PACKED", "SHIPPED", "SHIPPED", "DELIVERED"] as const;
const parcelStates = [null, "PENDING_PACKING", "PACKED", "BOOKED", "IN_TRANSIT", "DELIVERED"] as const;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const date = z.iso.date();
const note = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[\x20-\x7e\x80-\uffff]+$/).regex(/^[^<>]+$/);
const dimension = z.int().positive().max(10000);
const grams = z.int().positive().max(1000000);
const parcel = z.strictObject({
  packedWeightGrams: grams,
  lengthMm: dimension,
  widthMm: dimension,
  heightMm: dimension,
});
// Postal identifier syntax only. No carrier lookup or verification.
const number = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}\d{9}IN$/);
const booking = z.strictObject({
  number,
  date: date.optional(),
  grams: grams.optional(),
  bookingChargePaise: z.int32().positive().optional(),
});
const write = z.strictObject({
  revision: z.int().min(0).max(2147483646),
  key: id,
  change: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("advance"),
      id,
      stage: z.enum(stages),
      confirmedPair: z.literal(true).optional(),
      deliveryConfirmed: z.literal(true).optional(),
      date: date.optional(),
      note,
      shipment: booking.nullable(),
      parcel: parcel.optional(),
      occurredAt: z.iso.datetime({ offset: true }).optional(),
    }),
    z.strictObject({ kind: z.literal("exception"), id, stage: z.enum(["hold", "release"]), date, note }),
  ]),
});
const paging = {
  page: z
    .string()
    .regex(/^[1-9]\d{0,3}$/)
    .transform(Number)
    .default(1),
  limit: z
    .string()
    .regex(/^(?:[1-9]\d?|100)$/)
    .transform(Number)
    .default(25),
};
const list = z.strictObject({
  ...paging,
  status: z.union([z.enum(OrderStatus), z.literal("NEW")]).optional(),
  q: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[\x20-\uffff]+$/).regex(/^[^%_\\]+$/)
    .optional(),
});
const empty = z.strictObject({});
export const include = {
  items: true,
  stockReservations: true,
  shippingQuote: {
    select: {
      service: true,
      destinationPincode: true,
      shippingFeePaise: true,
      tariffSource: true,
      tariffVersion: true,
    },
  },
  paymentAllocation: { select: { paymentCaptureId: true, allocatedAt: true } },
  payments: {
    select: {
      gatewayPaymentId: true,
      gatewayOrderId: true,
      status: true,
      amountPaise: true,
      currency: true,
      reconciliationStatus: true,
      captures: {
        select: {
          id: true,
          gatewayPaymentId: true,
          amountPaise: true,
          currency: true,
          reconciliationStatus: true,
          refunds: { select: { gatewayStatus: true, reconciliationStatus: true } },
        },
      },
    },
  },
  shipment: { include: { trackingEvents: { orderBy: [{ occurredAt: "asc" }, { id: "asc" }] } } },
  fulfilmentEvents: { orderBy: { revision: "asc" } },
} satisfies Prisma.OrderInclude;
export type Row = Prisma.OrderGetPayload<{ include: typeof include }>;

function paid(o: Row) {
  const p = o.payments[0],
    c = p?.captures[0],
    quote = o.shippingQuote;
  return !!(
    o.paymentAllocation &&
    o.payments.length === 1 &&
    p.status === "CAPTURED" &&
    p.currency === "INR" &&
    p.amountPaise === o.totalPaise &&
    p.reconciliationStatus === "RESOLVED" &&
    p.gatewayOrderId &&
    p.captures.length === 1 &&
    c.gatewayPaymentId &&
    c.gatewayPaymentId === p.gatewayPaymentId &&
    c.id === o.paymentAllocation.paymentCaptureId &&
    c.reconciliationStatus === "ALLOCATED_TO_ORDER" &&
    c.currency === "INR" &&
    c.amountPaise === o.totalPaise &&
    c.refunds.every((r) => r.gatewayStatus === "FAILED" && r.reconciliationStatus === "RESOLVED") &&
    quote &&
    quote.tariffSource === "contract-reference-v1" &&
    quote.service === o.shippingService &&
    quote.destinationPincode === o.pincode &&
    quote.shippingFeePaise === o.shippingFeePaise &&
    o.shippingFeePaise >= 0 &&
    o.taxPaise >= 0 &&
    o.totalPaise === o.subtotalPaise + o.shippingFeePaise + o.taxPaise &&
    o.items.length &&
    o.items.length === o.stockReservations.length &&
    new Set(o.items.map((i) => i.productVariantId)).size === o.items.length &&
    o.items.every(
      (i) =>
        i.productVariantId &&
        i.quantity > 0 &&
        i.unitPricePaise > 0 &&
        i.lineTotalPaise === i.quantity * i.unitPricePaise &&
        o.stockReservations.some(
          (r) =>
            r.status === "CONSUMED" &&
            r.productVariantId === i.productVariantId &&
            r.quantity === i.quantity &&
            r.consumedAt &&
            r.consumedAt < r.expiresAt,
        ),
    ) &&
    o.items.reduce((sum, i) => sum + i.lineTotalPaise, 0) === o.subtotalPaise
  );
}

export function index(o: Row) {
  const s = o.shipment;
  if (
    s &&
    (s.service !== o.shippingService ||
      s.destinationPincode !== o.pincode ||
      s.originPincode !== "500070" ||
      s.originPostOffice !== "Autonagar Post Office")
  )
    return -1;
  const n = orderStates.findIndex(
    (state, i) => state === o.status && (s?.status ?? null) === parcelStates[i],
  );
  if (n < 0) return -1;
  // Older records may have only some actual measurements.
  if (s && (
    (s.packedWeightGrams != null && !grams.safeParse(s.packedWeightGrams).success) ||
    [s.lengthMm, s.widthMm, s.heightMm].some(v => v != null && !dimension.safeParse(v).success)
  )) return -1;
  if (
    n >= 3
      ? !s?.bookedAt || !number.safeParse(s.consignmentNumber).success
      : s?.consignmentNumber || s?.bookedAt
  )
    return -1;
  const history = o.fulfilmentEvents.filter((e) => stages.some((stage) => stage === e.stage));
  return history.length === n && history.every((e, i) => e.stage === stages[i + 1]) ? n : -1;
}
function held(o: Row) {
  return (
    o.fulfilmentEvents.filter((e) => e.stage === "hold" || e.stage === "release").at(-1)?.stage ===
    "hold"
  );
}
export const eligible = (o: Row) => paid(o) && index(o) >= 0 && !held(o);
export const service = (o: Row) => (o.shippingService === "PARCEL_RETAIL" ? "standard" : "express");
const local = (d: Date) => new Date(d.getTime() + 19800000).toISOString();
const day = (d: Date) => local(d).slice(0, 10);
function history(o: Row) {
  const first = o.paymentAllocation;
  if (!first) return [];
  return [
    { stage: stages[0], date: day(first.allocatedAt), note: "Payment allocated" },
    ...o.fulfilmentEvents
      .filter((e) => stages.some((s) => s === e.stage))
      .map(({ stage, date, note }) => ({ stage, date, note })),
  ];
}
function ownerOrder(o: Row) {
  const s = o.shipment;
  return {
    id: o.orderNumber,
    date: day(o.createdAt),
    time: local(o.createdAt).slice(11, 16),
    customer: o.customerName,
    phone: o.customerMobile,
    pin: o.pincode,
    address: [o.shippingAddress1, o.shippingAddress2, o.landmark, o.city, o.state]
      .filter(Boolean)
      .join(", "),
    payment: "CAPTURED",
    verified: true,
    reconciliation: "CLEAR",
    service: service(o),
    version: 1,
    parcel: s && [s.packedWeightGrams, s.lengthMm, s.widthMm, s.heightMm].some(v => v != null) ? {
      packedWeightGrams: s.packedWeightGrams, lengthMm: s.lengthMm, widthMm: s.widthMm, heightMm: s.heightMm,
    } : null,
    bookingChargePaise: s?.bookingChargePaise ?? null,
    shippingPaise: o.shippingFeePaise,
    taxPaise: o.taxPaise,
    totalPaise: o.totalPaise,
    items: o.items.map((i) => ({
      sku: i.sku,
      name: i.productName,
      pack: i.variantLabel,
      units: i.quantity,
      unitPaise: i.unitPricePaise,
    })),
    shipment: s?.consignmentNumber
      ? { number: s.consignmentNumber, date: history(o)[3].date, grams: s.packedWeightGrams }
      : null,
    history: history(o),
  };
}
function summary(o: Row) {
  const clear = eligible(o);
  return {
    id: o.orderNumber,
    status: o.status,
    createdAt: o.createdAt,
    totalPaise: o.totalPaise,
    customer: o.customerName,
    stage: stages[index(o)] ?? null,
    held: held(o),
    ready: clear && ["CONFIRMED", "PROCESSING", "PACKED"].includes(o.status),
    manualReconciliation:
      o.status === "PAYMENT_REVIEW" ||
      (!!o.paymentAllocation && !paid(o)) ||
      o.payments.some((p) => ["PENDING_REVIEW", "REFUND_REQUESTED"].includes(p.reconciliationStatus)),
    payment: o.payments[0]?.status ?? "UNPAID",
    allocated: !!o.paymentAllocation,
    expired: o.stockReservations.some(
      (r) => r.status === "EXPIRED" || (r.status === "ACTIVE" && r.expiresAt <= new Date()),
    ),
  };
}

class Conflict extends Error {}
function check(value: unknown): asserts value {
  if (!value) throw new Conflict();
}
async function revision(tx: Tx) {
  return (
    (await tx.fulfilmentEvent.findFirst({ orderBy: { revision: "desc" }, select: { revision: true } }))
      ?.revision ?? 0
  );
}
async function advance(tx: Tx, input: z.infer<typeof write>, actor: string, pairedAt?: Date) {
  const { change: c, key } = input;
  const locked = await tx.$queryRaw<
    { id: string }[]
  >`SELECT "id" FROM "Order" WHERE "orderNumber"=${c.id} FOR UPDATE`;
  check(locked.length === 1);
  const orderId = locked[0].id;
  // Also serialize with payment-only reconciliation flags. Read committed sees
  // the winning refund/allocation after waiting for these locks.
  await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "orderId"=${orderId} ORDER BY "id" FOR UPDATE`;
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const previous = await tx.fulfilmentEvent.findUnique({ where: { key } });
  let current = await revision(tx);
  if (previous) {
    check(
      previous.actor === actor && previous.fingerprint === fingerprint && previous.revision === current,
    );
    return;
  }
  check(current === input.revision);
  // Derive the business date after fingerprinting so retries remain identical.
  const now = pairedAt ?? new Date();
  const businessDate = c.date ?? day(now);
  if (c.kind === "advance") check((c.stage === "delivered") === !!c.deliveryConfirmed);
  // Both owner-confirmed events use the same transaction, locks and transition checks.
  if (c.kind === "advance" && c.confirmedPair) {
    check(c.stage === "ready_for_dispatch" || c.stage === "delivered");
    const stage = c.stage === "delivered" ? "in_transit" : "packing";
    await advance(tx, {
      revision: current,
      key: createHash("sha256").update("first:" + key).digest("hex"),
      change: { kind: "advance", id: c.id, stage, date: c.date, shipment: null,
        note: "Owner confirmed " + stage + " with " + c.stage },
    }, actor, now);
    current++;
  }
  const o = await tx.order.findUnique({ where: { id: orderId }, include });
  check(o && o.shippingService && o.paymentAllocation);
  const n = index(o);
  check(
    n >= 0 &&
      businessDate <= day(now) &&
      businessDate >= (o.fulfilmentEvents.at(-1)?.date ?? day(o.paymentAllocation.allocatedAt)),
  );
  if (c.kind === "exception") {
    check((c.stage === "hold") !== held(o));
    // Releasing a manual hold cannot override a payment block.
    if (c.stage === "release") check(paid(o));
  } else {
    check(eligible(o) && stages[n + 1] === c.stage);
    check(
      (!c.parcel || c.stage === "ready_for_dispatch") && (c.stage === "dispatched") === !!c.shipment,
    );
    const status = parcelStates[n + 1];
    check(status);
    if (c.shipment)
      check((!c.shipment.date || c.shipment.date === businessDate) &&
        (c.shipment.grams === undefined || c.shipment.grams === o.shipment?.packedWeightGrams));
    if (c.parcel) {
      for (const field of Object.keys(c.parcel) as (keyof typeof c.parcel)[]) {
        const actual = o.shipment?.[field];
        check(actual == null || actual === c.parcel[field]);
      }
    }
    // Board moves share one server timestamp. Legacy date-only entries use midnight IST.
    const occurredAt = new Date(c.occurredAt ?? (c.date ? c.date + "T00:00:00+05:30" : now));
    if (c.occurredAt) {
      check(
        n >= 2 &&
          day(occurredAt) === businessDate &&
          occurredAt <= now &&
          occurredAt >= o.paymentAllocation.allocatedAt,
      );
    }
    const last = o.shipment?.trackingEvents.at(-1);
    if (last) check(occurredAt >= last.occurredAt);
    const data = {
      status,
      ...c.parcel,
      ...(c.shipment && {
        consignmentNumber: c.shipment.number,
        bookedAt: occurredAt,
        bookingChargePaise: c.shipment.bookingChargePaise,
      }),
    };
    const shipment = o.shipment
      ? await tx.shipment.update({ where: { orderId }, data })
      : await tx.shipment.create({
          data: {
            ...data,
            orderId,
            service: o.shippingService,
            destinationPincode: o.pincode,
            originPostOffice: "Autonagar Post Office",
            originPincode: "500070",
          },
        });
    await tx.order.update({ where: { id: orderId }, data: { status: orderStates[n + 1] } });
    if (n >= 2)
      await tx.trackingEvent.create({
        data: {
          shipmentId: shipment.id,
          source: "MANUAL",
          eventCode: c.stage,
          description: "Owner recorded " + c.stage.replaceAll("_", " "),
          occurredAt,
        },
      });
  }
  // The unique global revision also arbitrates simultaneous writes to different orders.
  await tx.fulfilmentEvent.create({
    data: {
      orderId,
      revision: current + 1,
      actor,
      key,
      fingerprint,
      stage: c.stage,
      date: businessDate,
      note: c.note,
    },
  });
  await tx.auditLog.create({
    data: {
      adminId: actor,
      action: "FULFILMENT_" + c.stage.toUpperCase(),
      entityType: "Order",
      entityId: orderId,
      metadata: { revision: current + 1, source: "MANUAL" },
    },
  });
}

function read<T>(work: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
async function pageOf(tx: Tx, query: z.infer<typeof list>, queue: boolean) {
  const { page, limit, status, q } = query;
  const contains = { contains: q, mode: "insensitive" as const };
  const where: Prisma.OrderWhereInput = {
    status: status === "NEW" ? { in: ["CONFIRMED","PROCESSING"] } : status,
    ...(queue && {
      AND: [{ status: { in: [...orderStates] } }, { paymentAllocation: { isNot: null } }],
    }),
    ...(q && {
      OR: [
        { orderNumber: contains },
        { customerName: contains },
        { customerMobile: contains },
        { shipment: { consignmentNumber: contains } },
      ],
    }),
  };
  const rows = await tx.order.findMany({
    where,
    include,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * limit,
    take: limit + 1,
  });
  // Bound database work even when every candidate is blocked. Clients must
  // follow nextPage even if all rows on this page were filtered out.
  const nextPage = rows.length > limit ? page + 1 : null;
  const slice = rows.slice(0, limit);
  return { page, nextPage, rows: queue ? slice.filter(eligible).map(ownerOrder) : slice.map(summary) };
}
async function snapshot(tx: Tx, query: z.infer<typeof list>) {
  const { rows, page, nextPage } = await pageOf(tx, query, true);
  return {
    revision: await revision(tx),
    orders: rows,
    page,
    nextPage,
    tariffs: [{ version: 1, origin: "500070", rates, reason: "contract-reference-v1" }],
  };
}
export const operations = Router();
operations.get("/orders", async (req, res) => {
  const { bucket, ...query } = list
    .extend({ bucket: z.enum(["ready", "expired", "unpaid", "refunded", "review"]).optional() })
    .parse(req.query);
  const data = await read(async (tx) => {
    const result = await pageOf(tx, query, false);
    return {
      ...result,
      rows: result.rows.filter((o) => {
        if (!bucket) return true;
        if (!("ready" in o)) return false;
        switch (bucket) {
          case "ready":
            return o.ready;
          case "expired":
            return o.expired;
          case "unpaid":
            return !o.allocated && !o.expired && !o.manualReconciliation && o.payment !== "REFUNDED";
          case "refunded":
            return o.payment === "REFUNDED";
          case "review":
            return o.manualReconciliation;
        }
      }),
    };
  });
  res.json({ status: 200, data });
});
operations.get("/orders/:number", async (req, res) => {
  empty.parse(req.query);
  const orderNumber = id.parse(req.params.number);
  const data = await read(async (tx) => {
    const o = await tx.order.findUnique({ where: { orderNumber }, include });
    if (!o) return null;
    return {
      ...summary(o),
      revision: await revision(tx),
      phone: o.customerMobile,
      address: [o.shippingAddress1, o.shippingAddress2, o.landmark, o.city, o.state]
        .filter(Boolean)
        .join(", "),
      pin: o.pincode,
      shippingService: o.shippingService,
      shippingFeePaise: o.shippingFeePaise,
      subtotalPaise: o.subtotalPaise,
      taxPaise: o.taxPaise,
      items: o.items,
      shipment: o.shipment,
      history: history(o),
      events: o.fulfilmentEvents.map(({ stage, date, note, createdAt, actor }) => ({
        stage,
        date,
        note,
        createdAt,
        actor,
      })),
      payments: o.payments.map(({ status, currency, amountPaise, reconciliationStatus, captures }) => ({
        status,
        currency,
        amountPaise,
        reconciliationStatus,
        captures: captures.map(({ amountPaise, currency, reconciliationStatus, refunds }) => ({
          amountPaise,
          currency,
          reconciliationStatus,
          refunds,
        })),
      })),
    };
  });
  if (!data) {
    res.status(404).json({ status: 404 });
    return;
  }
  res.json({ status: 200, data });
});
operations.get("/operations", async (req, res) => {
  const query = list.parse(req.query);
  res.json({ status: 200, data: await read((tx) => snapshot(tx, query)) });
});
operations.post("/operations", async (req, res) => {
  const query = list.parse(req.query);
  const input = write.parse(req.body);
  const data = await prisma.$transaction(
    async (tx) => {
      await advance(tx, input, res.locals.owner.ownerId);
      return snapshot(tx, query);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
  res.json({ status: 200, data });
});
operations.use(((e, _req, res, next) => {
  const status =
    e instanceof z.ZodError
      ? 400
      : e instanceof Conflict || ["P2002", "P2025", "P2034"].includes(e?.code)
        ? 409
        : 0;
  if (!status) return next(e);
  res.status(status).json({ status });
}) satisfies ErrorRequestHandler);

const unavailable = { success: false, code: "UNAVAILABLE" };
export const guestOrders = Router();
guestOrders.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
guestOrders.use(
  rateLimit({
    limit: 60,
    windowMs: 60000,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: unavailable,
  }),
);
guestOrders.use(json({ limit: "1kb", inflate: false }));
guestOrders.post(["/confirmation", "/tracking", "/access", "/history"], async (req, res) => {
  const body = z.strictObject({ orderNumber: id }).safeParse(req.body);
  const deny = () => {
    res.status(404).json(unavailable);
  };
  const auth = req.get("Authorization");
  if (!body.success || !empty.safeParse(req.query).success || !auth) return deny();
  const path = req.path.toLowerCase().replace(/\/$/, "");
  const history = path === "/history";
  const issue = path === "/access";
  if (history) {
    const expires = historyExpiry(body.data.orderNumber, auth);
    if (!expires) return deny();
    if (expires <= Date.now()) {
      res.status(410).json(unavailable);
      return;
    }
  }
  const o = await read(async (tx) => {
    const ref = await tx.order.findUnique({
      where: { orderNumber: body.data.orderNumber },
      select: { id: true },
    });
    if (!ref || (!history && !hasPaymentAccess(ref.id, auth))) return null;
    return tx.order.findUnique({ where: { id: ref.id }, include: { ...include, items: {include: {
      productVariant: {select: {product: {select: {isActive:true, images: {orderBy: {sortOrder:"asc"}, take:1, select:{imageUrl:true}}}}}}
    }}} });
  });
  if (!o?.shippingService) return deny();
  if ((history || issue) && (o.guestAccessRevokedAt || !paid(o) || index(o) < 0)) return deny();
  if (issue) {
    const token = issueHistory(o.orderNumber, o.paymentAllocation!.allocatedAt);
    if (!token) return deny();
    res.json({ token });
    return;
  }
  const identity = { orderId: o.id, orderNumber: o.orderNumber, shippingServiceId: service(o) };
  if (!paid(o) || index(o) < 0) {
    res.json({
      success: true,
      data: { ...identity, paymentStatus: "PENDING", reconciliationStatus: "REQUIRED" },
    });
    return;
  }
  const common = {
    ...identity,
    paymentStatus: "CAPTURED",
    orderStatus: "CONFIRMED",
    reconciliationStatus: "CLEAR",
  };
  const receipt = () => ({
    currency: "INR",
    totalPaise: o.totalPaise,
    subtotalPaise: o.subtotalPaise,
    shippingFeePaise: o.shippingFeePaise,
    taxPaise: o.taxPaise,
    items: o.items.map(
      ({
        productVariant,
        productVariantId,
        productName,
        sku,
        variantLabel,
        unitPricePaise,
        quantity,
        lineTotalPaise,
      }) => ({
        ...(history && productVariant?.product.isActive ? {image:productVariant.product.images[0]?.imageUrl} : {}),
        productVariantId,
        productName,
        sku,
        variantLabel,
        unitPricePaise,
        quantity,
        lineTotalPaise,
      }),
    ),
  });
  if (path === "/confirmation") {
    res.json({ success: true, data: { ...common, ...receipt() } });
    return;
  }
  const events = o.fulfilmentEvents.filter((e) => stages.some((s) => s === e.stage));
  res.json({
    success: true,
    data: {
      ...common,
      ...(history ? { ...receipt(), confirmedAt: o.paymentAllocation!.allocatedAt } : {}),
      status: stages[index(o)],
      consignmentNumber: o.shipment?.consignmentNumber ?? null,
      carrier: "India Post",
      carrierVerified: false,
      source: events.length ? "MANUAL" : "SYSTEM",
      updatedAt: events.at(-1)?.createdAt ?? o.paymentAllocation!.allocatedAt,
      serverTime: new Date(),
      history: events.map((e) => ({
        stage: e.stage,
        date: e.date,
        recordedAt: e.createdAt,
        source: "MANUAL",
      })),
    },
  });
});
guestOrders.use((_req, res) => {
  res.status(404).json(unavailable);
});
guestOrders.use(((e, _req, res, _next) => {
  res.status(e?.status >= 400 && e.status < 500 ? 400 : 503).json(unavailable);
}) satisfies ErrorRequestHandler);
