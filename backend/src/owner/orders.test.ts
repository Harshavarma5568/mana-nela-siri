import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import test, { mock } from "node:test";
import express from "express";
import { csrf } from "./security.js";
import { paymentAccess } from "../services/payment-access.js";

const origin = "https://owner.example.test";
const token = randomBytes(32).toString("base64url");
process.env.GUEST_PAYMENT_SECRET = randomBytes(32).toString("hex");
const proof = (id = "o", end = new Date()) => "Bearer " + paymentAccess(id, end).paymentToken;
const created = new Date(Date.now() - 3600000);
const date = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const service = "SPEED_POST_PARCEL_RETAIL";
const orderNumber = "MNS-TEST";
const parcel = { packedWeightGrams: 1000, lengthMm: 200, widthMm: 100, heightMm: 150 };
const shipment = { number: "EE123456785IN", date, grams: 1000, bookingChargePaise: 3900 };
function fixture(): any {
  return {
    id: "o",
    orderNumber,
    createdAt: created,
    status: "CONFIRMED",
    customerName: "Private buyer",
    customerMobile: "9000000000",
    shippingAddress1: "Private house",
    city: "Hyderabad",
    state: "Telangana",
    pincode: "500001",
    shippingService: service,
    shippingFeePaise: 3600,
    subtotalPaise: 4000,
    totalPaise: 7600,
    taxPaise: 0,
    shippingQuote: {
      service,
      destinationPincode: "500001",
      shippingFeePaise: 3600,
      tariffSource: "contract-reference-v1",
    },
    items: [
      {
        productVariantId: "v",
        quantity: 2,
        productName: "Historic",
        variantLabel: "1L",
        sku: "OLD",
        unitPricePaise: 2000,
        lineTotalPaise: 4000,
      },
    ],
    stockReservations: [
      {
        productVariantId: "v",
        quantity: 2,
        status: "CONSUMED",
        consumedAt: created,
        expiresAt: new Date(created.getTime() + 300000),
      },
    ],
    payments: [
      {
        gatewayOrderId: "gateway-order",
        gatewayPaymentId: "gateway-payment",
        status: "CAPTURED",
        amountPaise: 7600,
        currency: "INR",
        reconciliationStatus: "RESOLVED",
        captures: [
          {
            gatewayPaymentId: "gateway-payment",
            id: "private-capture",
            amountPaise: 7600,
            currency: "INR",
            reconciliationStatus: "ALLOCATED_TO_ORDER",
            refunds: [],
          },
        ],
      },
    ],
    paymentAllocation: { paymentCaptureId: "private-capture", allocatedAt: created },
    shipment: null,
    fulfilmentEvents: [],
    audit: [],
  };
}
let row = fixture(),
  forbidden = false,
  failAudit = false,
  duplicate = false,
  query: any,
  client = 0;
const locks: string[] = [];
const tx = {
  $queryRaw(sql: TemplateStringsArray) {
    const text = sql.join("?");
    assert.match(text, /FOR UPDATE/);
    locks.push(text.includes('FROM "Order"') ? "order" : "payment");
    return [{ id: "o" }];
  },
  order: {
    findUnique: ({ where, select }: any) =>
      where.id === "o" || where.orderNumber === orderNumber
        ? select
          ? { id: "o" }
          : structuredClone(row)
        : null,
    findMany: (args: any) => {
      query = args;
      return args.skip || (args.where.status && args.where.status !== row.status)
        ? []
        : [structuredClone(row)];
    },
    update: ({ data }: any) => Object.assign(row, data),
  },
  shipment: {
    create: ({ data }: any) => (row.shipment = { ...data, id: "s", trackingEvents: [] }),
    update: ({ data }: any) => {
      if (duplicate && data.consignmentNumber)
        throw Object.assign(Error("private conflict"), { code: "P2002" });
      return Object.assign(row.shipment, data);
    },
  },
  trackingEvent: { create: ({ data }: any) => row.shipment.trackingEvents.push(data) },
  fulfilmentEvent: {
    findFirst: () => row.fulfilmentEvents.at(-1),
    findUnique: ({ where }: any) => row.fulfilmentEvents.find((e: any) => e.key === where.key),
    create: ({ data }: any) => row.fulfilmentEvents.push({ ...data, createdAt: new Date() }),
  },
  auditLog: {
    create: ({ data }: any) => {
      if (failAudit) throw Error("private database error");
      row.audit.push(data);
    },
  },
};
// Deterministic transaction scheduling, not a PostgreSQL isolation test.
let tail = Promise.resolve();
function transaction(work: (db: typeof tx) => Promise<any>) {
  const result = tail.then(async () => {
    const before = structuredClone(row);
    try {
      return await work(tx);
    } catch (e) {
      row = before;
      throw e;
    }
  });
  tail = result.then(
    () => {},
    () => {},
  );
  return result;
}
function replace(path: string, namedExports: Record<string, unknown>) {
  mock.module(new URL(path, import.meta.url), { namedExports });
}
replace("../config/prisma.ts", { prisma: { $transaction: transaction } });
replace("../config/env.ts", { env: { NODE_ENV: "production", ADMIN_ORIGIN: origin } });
replace("./service.ts", {
  authenticate: (value: string) =>
    forbidden
      ? { status: "forbidden" }
      : value === token
        ? { status: "active", ownerId: "admin" }
        : { status: "unauthorized" },
  audit: () => {},
  login: () => {},
  logout: () => {},
  changePassword: () => {},
});
const { adminRouter } = await import("./routes.js");
const { guestOrders } = await import("./orders.js");
const app = express();
app.use((req, _res, next) => {
  Object.defineProperty(req, "ip", { value: "192.0.2." + client });
  next();
});
app.use("/api/admin", adminRouter());
app.use("/api/orders", guestOrders);
const server = app.listen(0, "127.0.0.1");
test.before(async () => {
  if (!server.listening) await once(server, "listening");
});
test.after(() => {
  server.close();
});
test.beforeEach(() => {
  client++;
  row = fixture();
  locks.length = 0;
  failAudit = duplicate = forbidden = false;
});
async function call(path: string, body?: unknown, headers: Record<string, string> = {}) {
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const response = await fetch("http://127.0.0.1:" + addr.port + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      ...(path.startsWith("admin/")
        ? { Cookie: "__Host-mns-owner=" + token, "X-Admin-CSRF": csrf(token) }
        : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { status: response.status, body: (await response.json()) as any };
}
const guest = (path = "tracking", auth = proof(), number = orderNumber) =>
  call("orders/" + path, { orderNumber: number }, { Authorization: auth });
const read = () => call("admin/operations");
test("history outlasts payment access but expires without renewal", async (t) => {
  const start = Date.now();
  const payment = proof();
  const auth = "Bearer " + (await guest("access", payment)).body.token;
  const day = 86400000;
  const clock = t.mock.method(Date, "now", () => start + 2 * day);
  assert.equal((await guest("access", payment)).status, 404);
  assert.equal((await guest("history", auth)).status, 200);
  clock.mock.mockImplementation(() => start + 181 * day);
  assert.equal((await guest("history", auth)).status, 410);
  assert.equal((await guest("history", auth, "other")).status, 404);
});
test("history is scoped, read-only and revocable", async () => {
  const issued = await guest("access");
  assert.equal(issued.status, 200);
  const auth = "Bearer " + issued.body.token;
  const result = await guest("history", auth);
  assert.equal(result.status, 200);
  assert.equal(result.body.data.totalPaise, row.totalPaise);
  assert.deepEqual(result.body.data.items, (await guest("confirmation")).body.data.items);
  assert.ok(Array.isArray(result.body.data.history));
  assert.doesNotMatch(JSON.stringify(result.body), /private|address|phone|token/i);
  assert.equal((await guest("history", auth, "another")).status, 404);
  assert.equal((await guest("history", proof())).status, 404);
  assert.equal((await guest("history", "")).status, 404);
  assert.equal((await guest("access", auth)).status, 404);
  assert.equal((await guest("confirmation", auth)).status, 404);
  row.guestAccessRevokedAt = new Date();
  assert.equal((await guest("history", auth)).status, 404);
  assert.equal((await guest("access")).status, 404);
});
function request(stage: string, revision = row.fulfilmentEvents.length) {
  return {
    key: "key-" + revision,
    revision,
    change: {
      id: orderNumber,
      kind: "advance",
      stage,
      date,
      ...(stage === "delivered" ? { deliveryConfirmed: true } : {}),
      note: "Private note",
      shipment: stage === "dispatched" ? shipment : null,
      ...(stage === "ready_for_dispatch" ? { parcel } : {}),
    },
  };
}
const submit = (input: unknown) => call("admin/operations", input);
const sequence = ["packing", "ready_for_dispatch", "dispatched", "in_transit", "delivered"];
test("zero shipping remains eligible only with a matching paid quote and totals", async () => {
  row.subtotalPaise = row.totalPaise = row.items[0].lineTotalPaise = 110000;
  row.items[0].unitPricePaise = 55000;
  row.payments[0].amountPaise = row.payments[0].captures[0].amountPaise = 110000;
  row.shippingFeePaise = 0;
  assert.equal((await submit(request("packing"))).status,409);
  row.shippingQuote.shippingFeePaise = 0;
  assert.equal((await submit(request("packing"))).status,200);
});
test("board moves without measurements update private tracking and require confirmation", async () => {
  const send = (stage: string, fields: object) => submit({
    revision: row.fulfilmentEvents.length, key: stage,
    change: { kind: "advance", id: orderNumber, stage, note: "Owner update", shipment: null, ...fields },
  });
  assert.equal((await send("ready_for_dispatch", { confirmedPair: true })).status, 200);
  assert.equal(row.fulfilmentEvents[1].date, date);
  assert.equal((await send("dispatched", { shipment: { number: shipment.number } })).status, 200);
  assert.equal((await guest("tracking")).body.data.consignmentNumber, shipment.number);
  assert.equal((await send("delivered", { confirmedPair: true })).status, 409);
  assert.equal(row.status, "SHIPPED");
  assert.equal((await send("delivered", { confirmedPair: true, deliveryConfirmed: true })).status, 200);
  assert.equal((await guest("tracking")).body.data.status, "delivered");
  assert.deepEqual(row.fulfilmentEvents.map((e: {stage: string}) => e.stage), sequence);
  assert.equal(row.audit.length, 5);
  for (const key of Object.keys(parcel)) assert.equal(row.shipment[key] ?? null, null);
});
test("packing cannot overwrite actual measurements and dispatch preserves partial records", async () => {
  await advance(1);
  row.shipment.lengthMm = 123;
  const input = request("ready_for_dispatch");
  assert.equal((await submit(input)).status, 409);
  delete input.change.parcel;
  assert.equal((await submit(input)).status, 200);
  const dispatch = request("dispatched");
  assert.equal((await submit({ ...dispatch, change: {
    ...dispatch.change, shipment: { number: shipment.number },
  } })).status, 200);
  assert.equal(row.shipment.lengthMm, 123);
  assert.equal(row.shipment.packedWeightGrams ?? null, null);
});
test("confirmed pairs preserve each transition and replay safely", async () => {
  for (const stage of ["ready_for_dispatch","dispatched","delivered"]) {
    const input = request(stage);
    if (stage !== "dispatched") Object.assign(input.change,{confirmedPair:true});
    assert.equal((await submit(input)).status,200);
    assert.equal((await submit(input)).status,200);
  }
  assert.deepEqual(row.fulfilmentEvents.map((e:{stage:string})=>e.stage),sequence);
});
async function advance(count: number) {
  for (const stage of sequence.slice(0, count)) assert.equal((await submit(request(stage))).status, 200);
}
test("anonymous owner listing is denied", async () =>
  assert.equal((await call("admin/orders", undefined, { Cookie: "" })).status, 401));
test("non-owner cannot dispatch", async () => {
  forbidden = true;
  assert.equal((await submit(request("dispatched"))).status, 403);
});
test("owner mutations require session CSRF and trusted origin", async () => {
  for (const headers of Array<Record<string, string>>(
    { "X-Admin-CSRF": "bad" },
    { Origin: "https://elsewhere.test" },
  ))
    assert.equal((await call("admin/operations", request("packing"), headers)).status, 403);
});
test("paid queue searches order and consignment, applies status and bounded pagination", async () => {
  const r = await call("admin/operations?q=TEST&limit=2&status=CONFIRMED");
  assert.equal(r.body.data.orders.length, 1);
  assert.equal(query.where.OR[3].shipment.consignmentNumber.contains, "TEST");
  assert.equal(query.take, 3);
  assert.equal((await call("admin/orders?status=SHIPPED")).body.data.rows.length, 0);
  assert.equal((await call("admin/orders?limit=101")).status, 400);
});
const blocks: Record<string, () => void> = {
  unpaid: () => (row.payments[0].status = "CREATED"),
  expired: () => (row.stockReservations[0].status = "EXPIRED"),
  unallocated: () => (row.paymentAllocation = null),
  refunded: () => (row.payments[0].status = "REFUNDED"),
  "refund pending": () => row.payments[0].captures[0].refunds.push({ gatewayStatus: "PENDING" }),
  "reconciliation required": () => (row.payments[0].reconciliationStatus = "PENDING_REVIEW"),
  "duplicate capture": () => row.payments[0].captures.push({}),
  "wrong gateway capture": () => (row.payments[0].gatewayPaymentId = "other"),
  "wrong allocated capture": () => (row.paymentAllocation.paymentCaptureId = "other"),
  "incorrect shipping quote": () => row.shippingQuote.shippingFeePaise++,
  "wrong currency": () => (row.payments[0].captures[0].currency = "USD"),
  "inconsistent line price": () => row.items[0].unitPricePaise++,
  "reservation quantity mismatch": () => row.stockReservations[0].quantity++,
};
for (const [label, block] of Object.entries(blocks))
  test(label + " excluded from queue and blocked under lock", async () => {
    block();
    assert.equal((await read()).body.data.orders.length, 0);
    assert.equal((await submit(request("packing"))).status, 409);
    assert.deepEqual(locks, ["order", "payment"]);
    assert.equal(row.audit.length, 0);
  });

test("all six fulfilment stages map to order and shipment history", async () => {
  assert.equal((await read()).body.data.orders[0].history[0].stage, "awaiting_packing");
  await advance(5);
  assert.equal(row.status, "DELIVERED");
  assert.equal(row.shipment.status, "DELIVERED");
  assert.deepEqual(
    row.fulfilmentEvents.map((e: any) => e.stage),
    sequence,
  );
  assert.equal(row.shipment.originPincode, "500070");
});
test("one private grant follows each owner transition through delivery", async () => {
  const auth = "Bearer " + (await guest("access")).body.token;
  for (const stage of sequence) {
    const owner = await submit(request(stage));
    assert.equal(owner.status, 200);
    const history = await guest("history", auth);
    assert.equal(history.status, 200);
    const view = history.body.data;
    assert.equal(view.status, stage);
    assert.equal(view.history.at(-1).stage, owner.body.data.orders[0].history.at(-1).stage);
    assert.equal(view.totalPaise, row.totalPaise);
    assert.equal(view.paymentStatus, "CAPTURED");
    assert.equal(view.consignmentNumber, row.shipment?.consignmentNumber ?? null);
  }
});
test("skipping and backward transitions fail", async () => {
  assert.equal((await submit(request("delivered"))).status, 409);
  await advance(2);
  assert.equal((await submit(request("packing"))).status, 409);
});
test("dated updates reject future or pre-allocation dates", async () => {
  for (const d of ["2099-01-01", "2000-01-01"]) {
    const input = request("packing");
    input.change.date = d;
    assert.equal((await submit(input)).status, 409);
  }
});
test("reject invalid measurements and allow omitted measurements", async () => {
  await advance(1);
  for (const bad of [{ lengthMm: 0 }, { heightMm: -1 }, { widthMm: 0.1 }, { packedWeightGrams: 0 }]) {
    const input = request("ready_for_dispatch");
    input.change.parcel = { ...parcel, ...bad };
    assert.equal((await submit(input)).status, 400);
  }
  const input = request("ready_for_dispatch");
  delete input.change.parcel;
  assert.equal((await submit(input)).status, 200);
});
test("India Post identifier and dispatch weight must match counter preparation", async () => {
  await advance(2);
  const input = request("dispatched");
  input.change.shipment = { ...shipment, number: "BAD123" };
  assert.equal((await submit(input)).status, 400);
  input.change.shipment = { ...shipment, grams: 99 };
  assert.equal((await submit(input)).status, 409);
});
test("duplicate tracking number conflicts roll back dispatch", async () => {
  await advance(2);
  duplicate = true;
  assert.equal((await submit(request("dispatched"))).status, 409);
  assert.equal(row.status, "PACKED");
  assert.equal(row.shipment.trackingEvents.length, 0);
});
test("identical dispatch replay is idempotent and changed payload is refused", async () => {
  await advance(2);
  const input = request("dispatched");
  assert.equal((await submit(input)).status, 200);
  assert.equal((await submit(input)).status, 200);
  input.change.note = "Different";
  assert.equal((await submit(input)).status, 409);
  assert.equal(row.shipment.trackingEvents.length, 1);
  assert.equal((await submit(request("dispatched"))).status, 409);
});
test("mock concurrent dispatch with different keys records one shipment event", async () => {
  await advance(2);
  const input = request("dispatched");
  const result = await Promise.all([submit(input), submit({ ...input, key: "another" })]);
  assert.deepEqual(result.map((r) => r.status).sort(), [200, 409]);
  assert.equal(row.shipment.trackingEvents.length, 1);
});
test("mock refund winning the order lock prevents concurrent dispatch", async () => {
  await advance(2);
  const refund = transaction(async () => {
    await new Promise((resolve) => setImmediate(resolve));
    blocks.refunded();
  });
  const [result] = await Promise.all([submit(request("dispatched")), refund]);
  assert.equal(result.status, 409);
  assert.equal(row.status, "PACKED");
});
test("post-dispatch refund flags manual reconciliation without reversing shipment", async () => {
  await advance(3);
  blocks["refund pending"]();
  assert.equal((await submit(request("in_transit"))).status, 409);
  const detail = (await call("admin/orders/" + orderNumber)).body.data;
  assert.equal(detail.manualReconciliation, true);
  assert.equal(detail.shipment.consignmentNumber, shipment.number);
  assert.equal(detail.shipment.trackingEvents.length, 1);
});
test("explicit holds and releases require audit and never bypass financial review", async () => {
  const exception = (stage: string) =>
    submit({
      ...request(stage),
      change: { kind: "exception", stage, id: orderNumber, date, note: "Check parcel" },
    });
  assert.equal((await exception("hold")).status, 200);
  assert.equal((await submit(request("packing"))).status, 409);
  blocks.refunded();
  assert.equal((await exception("release")).status, 409);
  row.payments[0].status = "CAPTURED";
  assert.equal((await exception("release")).status, 200);
  assert.equal(row.audit.length, 2);
});
test("audit failure rolls back status, history, tracking and idempotency record", async () => {
  await advance(2);
  failAudit = true;
  const result = await submit(request("dispatched"));
  assert.equal(result.status, 503);
  assert.ok(!JSON.stringify(result).includes("private"));
  assert.equal(row.status, "PACKED");
  assert.equal(row.fulfilmentEvents.length, 2);
  assert.equal(row.shipment.trackingEvents.length, 0);
  failAudit = false;
  assert.equal((await submit(request("dispatched"))).status, 200);
});
test("audit ties each manual transition to actor and order without address data", async () => {
  await advance(3);
  assert.deepEqual(row.audit[2], {
    adminId: "admin",
    entityType: "Order",
    entityId: "o",
    action: "FULFILMENT_DISPATCHED",
    metadata: { revision: 3, source: "MANUAL" },
  });
});
test("historical item prices, address and agreed charge survive higher booking cost", async () => {
  await advance(3);
  const data = (await guest("confirmation")).body.data;
  assert.equal(data.items[0].unitPricePaise, 2000);
  assert.equal(data.shippingFeePaise, 3600);
  assert.equal(data.totalPaise, 7600);
  assert.equal(row.shippingAddress1, "Private house");
  assert.equal(data.shippingServiceId, "express");
  assert.equal(row.shipment.bookingChargePaise, 3900);
});
test("guest proof for another order or expired proof grants no access", async () => {
  for (const auth of [proof("another"), proof("o", new Date(0))]) {
    for (const path of ["confirmation", "tracking"]) assert.equal((await guest(path, auth)).status, 404);
  }
});
test("order number alone and unknown number return identical denial", async () => {
  const denied = await guest("tracking", "");
  assert.equal(denied.status, 404);
  assert.deepEqual(denied, await guest("tracking", proof(), "unknown"));
});
test("pending payment returns no shipment or receipt", async () => {
  blocks.unpaid();
  const data = (await guest()).body.data;
  assert.equal(data.reconciliationStatus, "REQUIRED");
  assert.equal(data.consignmentNumber, undefined);
});
test("guest responses omit customer data, credentials, internal notes and audit", async () => {
  await advance(4);
  for (const path of ["confirmation", "tracking"]) {
    const result = await guest(path);
    assert.equal(result.status, 200);
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /private|admin|audit|9000000000|gateway|paymentToken|fingerprint/i,
    );
  }
});
test("manual history never claims carrier verification", async () => {
  await advance(4);
  const data = (await guest()).body.data;
  assert.equal(data.status, "in_transit");
  assert.equal(data.carrierVerified, false);
  assert.equal(data.source, "MANUAL");
  assert.equal(data.consignmentNumber, shipment.number);
  assert.ok(row.shipment.trackingEvents.every((e: any) => e.source === "MANUAL"));
});
test("frontend operations envelope, revision and guest confirmation contract", async () => {
  const result = await submit(request("packing"));
  assert.equal(result.body.status, 200);
  assert.equal(result.body.data.revision, 1);
  assert.equal(result.body.data.tariffs[0].origin, "500070");
  const order = result.body.data.orders[0];
  assert.equal(order.payment, "CAPTURED");
  assert.equal(order.history.at(-1).stage, "packing");
  const data = (await guest("confirmation")).body.data;
  assert.equal(data.orderStatus, "CONFIRMED");
  assert.equal(data.orderNumber, order.id);
  assert.equal(data.currency, "INR");
  assert.equal(data.totalPaise, order.totalPaise);
});

test("ready and manual reconciliation filters separate fulfilment exceptions", async () => {
  const bucket = async (name: string) => (await call("admin/orders?bucket=" + name)).body.data.rows;
  assert.equal((await bucket("ready")).length, 1);
  blocks["reconciliation required"]();
  assert.equal((await bucket("ready")).length, 0);
  assert.equal((await bucket("review")).length, 1);
});
test("manual tracking rejects a future timestamp even with a valid business date", async () => {
  await advance(3);
  const input = request("in_transit");
  assert.equal(
    (
      await submit({
        ...input,
        change: { ...input.change, occurredAt: new Date(Date.now() + 86400000).toISOString() },
      })
    ).status,
    409,
  );
  assert.equal(row.shipment.trackingEvents.length, 1);
});
