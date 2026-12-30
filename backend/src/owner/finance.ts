import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { eligible, include, index } from "./orders.js";
import { stockRows } from "./catalogue.js";

export const financial = {
  ...include,
  payments: {
    select: {
      ...include.payments.select,
      id: true,
      createdAt: true,
      captures: {
        select: {
          ...include.payments.select.captures.select,
          gatewayCreatedAt: true,
          recordedAt: true,
          refunds: {
            select: {
              gatewayStatus: true,
              reconciliationStatus: true,
              gatewayRefundId: true,
              amountPaise: true,
              currency: true,
              gatewayCreatedAt: true,
              processedAt: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.OrderInclude;
export type Account = Prisma.OrderGetPayload<{ include: typeof financial }>;
type Tx = Prisma.TransactionClient;
export const identifier = z.string().regex(/^[\w-]{1,128}$/);
export const paging = z.strictObject({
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
});
export function bounds({ page, limit }: { page: number; limit: number }) {
  return { skip: (page - 1) * limit, take: limit };
}
export function snapshot<T>(fn: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(fn, { isolationLevel: "RepeatableRead", timeout: 15000 });
}
export function ledger(o: Account) {
  const clear = eligible(o);
  const count = o.payments.reduce((n, p) => n + p.captures.length, 0);
  return o.payments.flatMap((p) =>
    (p.captures.length ? p.captures : [null]).map((c) => {
      const allocated = !!c && o.paymentAllocation?.paymentCaptureId === c.id;
      const problems: string[] = [];
      const mismatch =
        p.amountPaise !== o.totalPaise ||
        p.currency !== "INR" ||
        (c && (c.amountPaise !== o.totalPaise || c.currency !== "INR"));
      if (mismatch) problems.push("Amount mismatch");
      if (count > 1 || c?.reconciliationStatus === "DUPLICATE_REVIEW")
        problems.push("Duplicate payment");
      if (c?.reconciliationStatus === "LATE_PAYMENT_REVIEW") problems.push("Late capture");
      if (o.stockReservations.some((r) => r.status === "EXPIRED")) problems.push("Expired reservation");
      if (c && !allocated) problems.push("Unallocated capture");
      if (!c && (p.status === "CAPTURED" || o.paymentAllocation)) problems.push("Missing capture");
      if (
        c?.refunds.some((r) => r.gatewayStatus === "PENDING") ||
        c?.reconciliationStatus === "REFUND_PENDING"
      )
        problems.push("Pending refund");
      if (c?.refunds.some((r) => r.gatewayStatus === "PROCESSED") || p.status === "REFUNDED")
        problems.push("Refunded");
      if (
        p.reconciliationStatus === "PENDING_REVIEW" ||
        p.reconciliationStatus === "REFUND_REQUESTED" ||
        (c && !clear && !problems.length)
      )
        problems.push("Review required");
      const issue =
        problems.find((x) =>
          ["Duplicate payment", "Late capture", "Expired reservation", "Amount mismatch"].includes(x),
        ) ?? null;
      return {
        id: c?.gatewayPaymentId ?? p.gatewayPaymentId,
        orderId: o.orderNumber,
        gatewayOrder: p.gatewayOrderId,
        paymentId: p.id,
        state:
          clear && allocated
            ? "Captured"
            : problems.length
              ? "Reconciliation required"
              : p.status === "FAILED"
                ? "Failed"
                : "Pending",
        issue,
        problems,
        at: c?.gatewayCreatedAt ?? p.createdAt,
        expected: o.totalPaise,
        verifiedPaise: c?.amountPaise ?? null,
        currency: c?.currency ?? p.currency,
        allocated,
        status: p.status,
        reconciliation: p.reconciliationStatus,
        captureState: c?.reconciliationStatus ?? null,
        refunds: c?.refunds ?? [],
      };
    }),
  );
}
// The preview decoder cannot represent gateway-less attempts or refund review.
// Keep those in the full ledger, never invent a payment ID or an issue.
export function compatible(rows: ReturnType<typeof ledger>) {
  return rows.filter(
    (r) =>
      r.id &&
      /^pay_\w+$/.test(r.id) &&
      r.gatewayOrder &&
      /^order_\w+$/.test(r.gatewayOrder) &&
      r.currency === "INR" &&
      (r.state !== "Reconciliation required" ||
        (r.issue &&
          r.verifiedPaise &&
          (r.issue === "Amount mismatch") === (r.expected !== r.verifiedPaise))),
  );
}
export async function accounts(tx: Tx, page: z.infer<typeof paging>) {
  return tx.order.findMany({
    where: { payments: { some: {} } },
    include: financial,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...bounds(page),
  });
}
const iso = z.iso.date().refine((d) => d >= "2000-01-01" && d < "2100-01-01");
export const range = z
  .strictObject({
    from: iso,
    to: iso,
    interval: z.enum(["Daily", "Weekly", "Monthly", "Custom"]).default("Daily"),
  })
  .refine((r) => r.to >= r.from && Date.parse(r.to) - Date.parse(r.from) <= 365 * 86400000);
type Range = z.infer<typeof range>;
const local = (date: Date) => new Date(+date + 19800000).toISOString().slice(0, 10);
export function windowOf(r: Range) {
  return {
    gte: new Date(r.from + "T00:00:00+05:30"),
    lt: new Date(Date.parse(r.to + "T00:00:00+05:30") + 86400000),
  };
}
function period(date: string, r: Range) {
  if (r.interval === "Monthly") return date.slice(0, 7);
  if (r.interval === "Custom") return r.from + " / " + r.to;
  if (r.interval === "Weekly") {
    const monday = new Date(date);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    return monday.toISOString().slice(0, 10);
  }
  return date;
}
export class TooLarge extends Error {}
const max = 2000;
function bounded<T>(rows: T[]) {
  if (rows.length > max) throw new TooLarge();
  return rows;
}
function sum(a: number, b: number) {
  if (!Number.isSafeInteger(a + b) || b < 0) throw Error("Invalid accounting total");
  return a + b;
}
type Group = Map<string, { label: string; units: number; gross: number }>;
function add(map: Group, label: string, units: number, gross: number) {
  const row = map.get(label) ?? { label, units: 0, gross: 0 };
  map.set(label, { label, units: sum(row.units, units), gross: sum(row.gross, gross) });
}
const labels = [
  "Awaiting packing",
  "Packing",
  "Ready for dispatch",
  "Dispatched",
  "In transit",
  "Delivered",
];
export function report(orders: Account[], r: Range) {
  const { gte, lt } = windowOf(r);
  const inside = (d: Date) => d >= gte && d < lt;
  const periods: Group = new Map(),
    products: Group = new Map(),
    variants: Group = new Map();
  const fulfilment = new Map<string, number>(),
    reconciliation = new Map<string, number>();
  const sales = new Set<string>(),
    captures = new Set<string>(),
    refunds = new Set<string>(),
    allocated = new Set<string>();
  let captured = 0,
    gross = 0,
    shipping = 0,
    bookedCarrierPaise = 0,
    recordedBookings = 0,
    tax = 0,
    captureActivity = 0,
    allocatedRevenue = 0,
    refundActivity = 0,
    knownRefunds = 0;
  let incomplete = false,
    allocatedGoods = 0,
    allocatedShipping = 0,
    allocatedTax = 0;
  for (const o of orders) {
    const a = o.paymentAllocation;
    if (a && inside(a.allocatedAt) && !allocated.has(o.id)) {
      const funding = o.payments.flatMap((p) => p.captures).find((c) => c.id === a.paymentCaptureId);
      if (
        funding &&
        funding.currency === "INR" &&
        funding.amountPaise === o.totalPaise &&
        o.totalPaise === o.shippingFeePaise + o.taxPaise + o.subtotalPaise &&
        o.items.reduce((s, i) => s + i.quantity * i.unitPricePaise, 0) === o.subtotalPaise
      ) {
        allocated.add(o.id);
        allocatedRevenue = sum(allocatedRevenue, o.totalPaise);
        allocatedGoods = sum(allocatedGoods, o.subtotalPaise);
        allocatedShipping = sum(allocatedShipping, o.shippingFeePaise);
        allocatedTax = sum(allocatedTax, o.taxPaise);
      } else incomplete = true;
    }
    for (const p of o.payments)
      for (const c of p.captures) {
        for (const f of c.refunds) {
          if (f.gatewayStatus !== "PROCESSED" || refunds.has(f.gatewayRefundId)) continue;
          refunds.add(f.gatewayRefundId);
          if (
            f.reconciliationStatus === "MANUAL_REVIEW" ||
            f.currency !== "INR" ||
            f.amountPaise <= 0 ||
            f.amountPaise > c.amountPaise
          ) {
            incomplete = true;
            continue;
          }
          if (f.processedAt && inside(f.processedAt))
            refundActivity = sum(refundActivity, f.amountPaise);
          if (!f.processedAt) incomplete = true;
          if (inside(c.gatewayCreatedAt)) knownRefunds = sum(knownRefunds, f.amountPaise);
        }
      }
    for (const t of ledger(o)) {
      if (!inside(t.at) || captures.has(t.id ?? t.paymentId)) continue;
      captures.add(t.id ?? t.paymentId);
      const reason = t.issue ?? t.problems[0] ?? t.state;
      reconciliation.set(reason, (reconciliation.get(reason) ?? 0) + 1);
      if (t.verifiedPaise !== null) {
        if (t.currency !== "INR") {
          incomplete = true;
          continue;
        }
        captureActivity = sum(captureActivity, t.verifiedPaise);
      }
      if (t.state !== "Captured" || sales.has(o.id)) continue;
      sales.add(o.id);
      captured = sum(captured, o.totalPaise);
      gross = sum(gross, o.subtotalPaise);
      shipping = sum(shipping, o.shippingFeePaise);
      if (o.shipment?.bookingChargePaise != null) {
        bookedCarrierPaise = sum(bookedCarrierPaise, o.shipment.bookingChargePaise);
        recordedBookings++;
      }
      tax = sum(tax, o.taxPaise);
      add(periods, period(local(t.at), r), 1, o.subtotalPaise);
      const label = labels[index(o)];
      fulfilment.set(label, (fulfilment.get(label) ?? 0) + 1);
      for (const item of o.items) {
        add(products, item.productName, item.quantity, item.lineTotalPaise);
        add(
          variants,
          [item.productName, item.variantLabel, item.sku].join(" \u00b7 "),
          item.quantity,
          item.lineTotalPaise,
        );
      }
    }
  }
  // No gateway completeness certificate or merchandise refund split exists.
  return {
    captured,
    gross,
    count: sales.size,
    average: sales.size ? Math.round(gross / sales.size) : null,
    shipping,
    bookedCarrierPaise,
    recordedBookings,
    tax,
    captureActivity,
    allocatedRevenue,
    allocatedGoods,
    allocatedShipping,
    allocatedTax,
    allocationCount: allocated.size,
    processedRefundsByCapture: knownRefunds,
    processedRefundsByObservation: refundActivity,
    incompleteRecords: incomplete,
    refundFeedComplete: false,
    refunds: null,
    netCollected: null,
    netMerchandise: null,
    periods: [...periods.values()].sort((a, b) => a.label.localeCompare(b.label)),
    products: [...products.values()],
    variants: [...variants.values()],
    fulfilment: [...fulfilment],
    reconciliation: [...reconciliation],
  };
}
async function activity(tx: Tx, r: Range) {
  const dates = windowOf(r);
  return bounded(
    await tx.order.findMany({
      where: {
        OR: [
          { paymentAllocation: { allocatedAt: dates } },
          {
            payments: {
              some: {
                OR: [
                  { createdAt: dates },
                  {
                    captures: {
                      some: {
                        OR: [{ gatewayCreatedAt: dates }, { refunds: { some: { processedAt: dates } } }],
                      },
                    },
                  },
                ],
              },
            },
          },
        ],
      },
      include: financial,
      take: max + 1,
      orderBy: { id: "asc" },
    }),
  );
}
async function inventory(tx: Tx) {
  const variants = bounded(await tx.productVariant.findMany({ orderBy: { id: "asc" }, take: max + 1 }));
  return stockRows(tx, variants);
}
export function csv(rows: (string | number | null)[][]) {
  if (rows.length > max + 1) throw new TooLarge();
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell ?? "");
          const guard = /^[\s\p{Cf}\p{Cc}]*[=+@\uFF1D\uFF0B\uFF0D\uFF20-]|^[\t\r\n]/u.test(value)
            ? "'"
            : "";
          return '"' + guard + value.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
}

const kinds = z.enum(["orders", "sales", "payments", "inventory", "movements"]);
async function exportRows(tx: Tx, kind: z.infer<typeof kinds>, r: Range) {
  const dates = windowOf(r);
  if (kind === "orders") {
    const rows = bounded(
      await tx.order.findMany({
        where: { createdAt: dates },
        take: max + 1,
        orderBy: { id: "asc" },
        select: {
          orderNumber: true,
          status: true,
          createdAt: true,
          totalPaise: true,
          shippingFeePaise: true,
          taxPaise: true,
          shippingService: true,
          shipment: { select: { status: true, bookingChargePaise: true } },
        },
      }),
    );
    return csv([
      [
        "Order",
        "Created UTC",
        "Status",
        "Shipment",
        "Service",
        "Shipping paise",
        "Carrier booking paise",
        "Tax paise",
        "Total paise",
      ],
      ...rows.map((o) => [
        o.orderNumber,
        o.createdAt.toISOString(),
        o.status,
        o.shipment?.status ?? null,
        o.shippingService,
        o.shippingFeePaise,
        o.shipment?.bookingChargePaise ?? null,
        o.taxPaise,
        o.totalPaise,
      ]),
    ]);
  }
  if (kind === "movements") {
    const rows = bounded(
      await tx.stockMovement.findMany({
        where: { createdAt: dates },
        orderBy: { id: "asc" },
        take: max + 1,
        select: {
          id: true,
          createdAt: true,
          productVariantId: true,
          movementType: true,
          quantityChange: true,
        },
      }),
    );
    return csv([
      ["Movement", "UTC", "Variant ID", "Type", "Quantity"],
      ...rows.map((m) => [
        m.id,
        m.createdAt.toISOString(),
        m.productVariantId,
        m.movementType,
        m.quantityChange,
      ]),
    ]);
  }
  if (kind === "inventory") {
    const rows = await inventory(tx);
    const changes = bounded(
      await tx.stockMovement.groupBy({
        by: ["productVariantId"],
        where: { createdAt: dates },
        _sum: { quantityChange: true },
        orderBy: { productVariantId: "asc" },
        take: max + 1,
      }),
    );
    const totals = new Map(changes.map((c) => [c.productVariantId, c._sum.quantityChange]));
    return csv([
      ["SKU", "Current available", "Current reserved", "Threshold", "Movement delta in range"],
      ...rows.map((v) => [v.sku, v.available, v.reserved, v.threshold, totals.get(v.id) ?? 0]),
    ]);
  }
  const orders = await activity(tx, r);
  if (kind === "payments") {
    const rows = orders.flatMap(ledger).filter((t) => t.at >= dates.gte && t.at < dates.lt);
    return csv([
      [
        "Order",
        "UTC",
        "Payment",
        "Gateway status",
        "Reconciliation",
        "Allocated",
        "Expected paise",
        "Verified paise",
        "Issues",
      ],
      ...rows.map((t) => [
        t.orderId,
        t.at.toISOString(),
        t.id,
        t.status,
        t.reconciliation,
        t.allocated ? "yes" : "no",
        t.expected,
        t.verifiedPaise,
        t.problems.join(", "),
      ]),
    ]);
  }
  const data = report(orders, r);
  return csv([
    [
      "Period",
      "Paid orders",
      "Merchandise paise",
      "Shipping paise",
      "Recorded bookings",
      "Recorded carrier paise",
      "Tax paise",
      "Clear captures paise",
      "All captures paise",
      "Allocated paise",
      "Observed processed refunds paise",
    ],
    ...data.periods.map((p) => [p.label, p.units, p.gross, null, null, null, null, null, null, null, null]),
    [
      "Range total",
      data.count,
      data.gross,
      data.shipping,
      data.recordedBookings,
      data.bookedCarrierPaise,
      data.tax,
      data.captured,
      data.captureActivity,
      data.allocatedRevenue,
      data.processedRefundsByObservation,
    ],
  ]);
}

export const finance = Router();
finance.get("/reports", async (req, res) => {
  const r = range.parse(req.query);
  const data = await snapshot(async (tx) => {
    const result = report(await activity(tx, r), r);
    const rows = await inventory(tx);
    return {
      ...result,
      from: r.from,
      to: r.to,
      timeZone: "Asia/Kolkata",
      stock: rows.map((v) => ({
        sku: v.sku,
        available: v.available,
        reserved: v.reserved,
        threshold: v.threshold,
        low: v.available <= v.threshold,
      })),
    };
  });
  res.json(data);
});
finance.get("/exports/:kind", async (req, res) => {
  const kind = kinds.parse(req.params.kind),
    r = range.parse(req.query);
  const file = await snapshot((tx) => exportRows(tx, kind, r));
  await prisma.auditLog.create({
    data: {
      adminId: res.locals.owner.ownerId,
      action: "CSV_EXPORT",
      entityType: kind,
      metadata: { from: r.from, to: r.to },
    },
  });
  res
    .set("Content-Disposition", 'attachment; filename="' + kind + "-" + r.from + "-" + r.to + '.csv"')
    .set("X-Content-Type-Options", "nosniff")
    .type("text/csv")
    .send(file);
});
finance.get("/payments", async (req, res) => {
  const { view, ...page } = paging
    .extend({ view: z.enum(["ledger", "adapter"]).default("ledger") })
    .parse(req.query);
  const rows = (await snapshot((tx) => accounts(tx, page))).flatMap(ledger);
  res.json(view === "adapter" ? compatible(rows) : rows);
});
finance.get("/payments/summary", async (req, res) => {
  const r = range.parse(req.query);
  const data = await snapshot(async (tx) => {
    const orders = await activity(tx, r);
    const { gte, lt } = windowOf(r);
    const states = { CREATED: 0, AUTHORIZED: 0, CAPTURED: 0, FAILED: 0, REFUNDED: 0 };
    let unresolved = 0;
    for (const o of orders) {
      const entries = ledger(o);
      for (const p of o.payments) {
        if (p.createdAt < gte || p.createdAt >= lt) continue;
        states[p.status]++;
        if (entries.some((t) => t.paymentId === p.id && t.state === "Reconciliation required"))
          unresolved++;
      }
    }
    const totals = report(orders, r);
    return {
      byPaymentCreation: { states, unresolved },
      byAllocation: { count: totals.allocationCount, paise: totals.allocatedRevenue },
      byCapture: { paise: totals.captureActivity },
      byRefundObservation: { processedPaise: totals.processedRefundsByObservation },
    };
  });
  res.json(data);
});
finance.get("/payments/:id", async (req, res) => {
  z.strictObject({}).parse(req.query);
  const id = identifier.parse(req.params.id);
  const order = await snapshot((tx) =>
    tx.order.findFirst({
      where: { payments: { some: { OR: [{ id }, { captures: { some: { gatewayPaymentId: id } } }] } } },
      include: financial,
    }),
  );
  if (!order) return void res.sendStatus(404);
  res.json({ orderId: order.orderNumber, allocation: order.paymentAllocation, payments: ledger(order) });
});
finance.post("/payments/:id/review", async (req, res) => {
  z.strictObject({}).parse(req.query);
  const id = identifier.parse(req.params.id);
  const { reason } = z
    .strictObject({ reason: z.enum(["INVESTIGATING", "ESCALATED", "CHECKED_RECORDS"]) })
    .parse(req.body);
  const payment = await prisma.payment.findUnique({ where: { id }, select: { id: true } });
  if (!payment) return void res.sendStatus(404);
  await prisma.auditLog.create({
    data: {
      adminId: res.locals.owner.ownerId,
      action: "PAYMENT_REVIEW_NOTE",
      entityType: "Payment",
      entityId: id,
      metadata: { reason },
    },
  });
  res.json({ recorded: true });
});
