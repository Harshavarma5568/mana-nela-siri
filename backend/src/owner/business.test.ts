import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHmac } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { csrf } from "./security.js";

const now = new Date("2026-12-20T18:30:00Z");
function order(): any {
  const items = [1, 2].map((n) => ({
    productVariantId: "v" + n,
    productName: "Test",
    variantLabel: n + "L",
    sku: "S" + n,
    quantity: n,
    unitPricePaise: 1000,
    lineTotalPaise: n * 1000,
  }));
  return {
    id: "o",
    createdAt: now,
    orderNumber: "MNS-1",
    customerName: "Private buyer",
    shippingAddress1: "Private house",
    city: "Hyderabad",
    state: "Telangana",
    pincode: "500001",
    status: "CONFIRMED",
    shippingService: "PARCEL_RETAIL",
    shippingQuote: {
      tariffSource: "contract-reference-v1",
      shippingFeePaise: 100,
      destinationPincode: "500001",
      service: "PARCEL_RETAIL",
    },
    items,
    subtotalPaise: 3000,
    shippingFeePaise: 100,
    taxPaise: 10,
    totalPaise: 3110,
    stockReservations: items.map((i) => ({
      ...i,
      status: "CONSUMED",
      consumedAt: now,
      expiresAt: new Date(+now + 10000),
    })),
    payments: [
      {
        id: "p",
        gatewayOrderId: "order_1",
        gatewayPaymentId: "pay_1",
        status: "CAPTURED",
        currency: "INR",
        amountPaise: 3110,
        reconciliationStatus: "RESOLVED",
        createdAt: now,
        captures: [
          {
            id: "c",
            gatewayPaymentId: "pay_1",
            amountPaise: 3110,
            currency: "INR",
            gatewayCreatedAt: now,
            reconciliationStatus: "ALLOCATED_TO_ORDER",
            refunds: [],
          },
        ],
      },
    ],
    paymentAllocation: { paymentCaptureId: "c", allocatedAt: now },
    fulfilmentEvents: [],
    shipment: null,
  };
}
const origin = "https://owner.example.test",
  token = randomBytes(32).toString("base64url");
let o = order(),
  n: any,
  saved: any,
  pending = true,
  fail = false,
  role = "active",
  ip = 1;
const audit: any[] = [];
const db: any = {
  order: { findUnique: () => o, findMany: () => [o], findFirst: () => o },
  payment: { findUnique: () => ({ id: "p" }) },
  stockMovement: {
    findMany: () => [
      {
        id: "m",
        productVariantId: "v1",
        movementType: "ADJUSTMENT",
        createdAt: now,
        quantityChange: 2,
        reason: "Private house",
      },
    ],
    groupBy: () => [{ productVariantId: "v1", _sum: { quantityChange: 2 } }],
  },
  productVariant: { findMany: () => [{ id: "v1", sku: "S1", stockQuantity: 2, threshold: 2 }] },
  stockReservation: { groupBy: () => [{ productVariantId: "v1", _sum: { quantity: 3 } }] },
  businessSettings: {
    findUnique: () => saved,
    create: ({ data }: any) => (saved = { ...data, revision: 1 }),
    updateMany: ({ where, data }: any) => {
      if (where.id !== 1 || where.revision !== saved.revision) return { count: 0 };
      saved = { content: data.content, revision: saved.revision + 1 };
      return { count: 1 };
    },
  },
  auditLog: {
    findMany: ({ where, select, orderBy, skip, take }: any) => {
      assert.deepEqual(orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
      return audit
        .filter((row) =>
          Object.entries(where).every(
            ([k, v]: [string, any]) =>
              v === undefined ||
              (k === "createdAt" ? row.createdAt >= v.gte && row.createdAt < v.lt : row[k] === v),
          ),
        )
        .slice(skip, skip + take)
        .map((row) => Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])));
    },
    create: ({ data }: any) => {
      if (fail) throw Error("private");
      audit.push(data);
    },
  },
  $executeRaw(strings: TemplateStringsArray, ...params: string[]) {
    assert.deepEqual(params,["n","admin"]);
    readNotice = strings[0].includes("INSERT");
    return 1;
  },
  $queryRaw(strings: TemplateStringsArray) {
    const sql = strings.join("?");
    if (sql.includes("NoticeRead")) {
      if (sql.includes("unread")) return [{unread:n && !readNotice ? 1 : 0, latest:n ? "n":null}];
      return n ? [{id:"n",orderNumber:o.orderNumber,totalPaise:o.totalPaise,paidAt:now,read:readNotice}]:[];
    }
    if (sql.includes("OrderPaymentAllocation")) {
      assert.match(sql, /WHERE "paidNoticePending"[\s\S]*LIMIT 20 FOR UPDATE SKIP LOCKED/);
      return pending ? [{ id: "a", orderId: "o" }] : [];
    }
    if (sql.includes("NotificationLog")) {
      assert.match(sql, /FOR UPDATE SKIP LOCKED/);
      return n && (!n.leaseUntil || n.leaseUntil <= new Date()) ? [structuredClone(n)] : [];
    }
    return [{ id: "o" }];
  },
  orderPaymentAllocation: {
    update: ({ data }: any) => {
      if (fail) throw Error("rollback");
      pending = data.paidNoticePending;
    },
  },
  notificationLog: {
    findUnique: () => n && structuredClone(n),
    findFirst: () => n && structuredClone(n),
    findMany: () => (n ? [n] : []),
    create: ({ data }: any) => {
      assert.ok(!n);
      n = {
        ...data,
        id: "n",
        status: "PENDING",
        version: 1,
        attempts: 0,
        lease: null,
        providerId: null,
        allocation: { orderId: "o", paymentCaptureId: "c" },
        events: [{ ...data.events.create, createdAt: now }],
      };
    },
    updateMany: ({ where, data }: any) => {
      if (!Object.keys(where).every((k) => where[k] === n[k])) return { count: 0 };
      const attempts = n.attempts + (data.attempts?.increment ?? 0);
      Object.assign(n, data, { attempts });
      return { count: 1 };
    },
  },
  noticeEvent: {
    create: ({ data }: any) => n.events.push({ ...data, createdAt: new Date() }),
    findUnique: ({ where }: any) => n.events.find((e: any) => e.dedupe === where.dedupe),
  },
};
let tail = Promise.resolve();
function transaction(work: (tx: any) => any) {
  const run = tail.then(async () => {
    const before = structuredClone({ n, saved, pending });
    try {
      return await work(db);
    } catch (e) {
      ({ n, saved, pending } = before);
      throw e;
    }
  });
  tail = run.then(
    () => {},
    () => {},
  );
  return run;
}
db.$transaction = transaction;
function replace(path: string, namedExports: Record<string, unknown>) {
  mock.module(new URL(path, import.meta.url), { namedExports });
}
replace("../config/prisma.ts", { prisma: db });
replace("../config/env.ts", { env: { NODE_ENV: "production", ADMIN_ORIGIN: origin } });
replace("./service.ts", {
  authenticate: () => ({ status: role, ownerId: "admin" }),
  audit: () => {},
  login: () => {},
  logout: () => {},
  changePassword: () => {},
});
const { adminRouter } = await import("./routes.js");
const { publicSettings, preferences } = await import("./settings.js");
const { batch, enqueue, config, claim, prepare, send, digest, transition } =
  await import("../notifications/queue.js");
const { record, signed, webhook } = await import("../notifications/webhook.js");
const { report, range, ledger, compatible, csv } = await import("./finance.js");
const { requeue } = await import("./business.js");
const app = express();
app.use((req, _res, next) => {
  Object.defineProperty(req, "ip", { value: "192.0.2." + ip });
  next();
});
app.use("/api/admin", adminRouter());
app.use("/api/settings", publicSettings);
app.use("/api/webhooks/whatsapp", webhook);
const server = app.listen(0, "127.0.0.1");
test.before(async () => {
  if (!server.listening) await once(server, "listening");
});
test.after(() => {
  server.close();
});
let readNotice = false;
test.beforeEach(() => {
  readNotice = false;
  o = order();
  n = saved = null;
  role = "active";
  pending = true;
  fail = false;
  ip++;
  audit.length = 0;
});
async function call(path: string, body?: unknown, extra: Record<string, string> = {}) {
  const a = server.address();
  assert.ok(a && typeof a !== "string");
  const res = await fetch("http://127.0.0.1:" + a.port + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      Cookie: "__Host-mns-owner=" + token,
      "X-Admin-CSRF": csrf(token),
      ...extra,
    },
    body: JSON.stringify(body),
  });
  assert.equal(res.headers.get("cache-control"), "no-store");
  const text = await res.text();
  return {
    status: res.status,
    text,
    data: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null,
  };
}
const env = {
  WA_ENABLED: "true",
  WA_OWNER: "919999999999",
  WA_VERIFIED_OWNER: "919999999999",
  WA_TOKEN: randomBytes(32).toString("hex"),
  WA_TEMPLATE: "paid",
  WA_APPROVED_TEMPLATE: "paid:en",
  WA_LANGUAGE: "en",
  WA_PHONE_ID: "1234567",
  WA_VERSION: "v22.0",
  WA_APP_SECRET: randomBytes(32).toString("hex"),
  WA_VERIFY_TOKEN: randomBytes(32).toString("hex"),
};
const c = config(env)!;
const r = range.parse({ from: "2026-12-21", to: "2026-12-21" });
async function start() {
  await transaction(enqueue);
  const job = await transaction(claim);
  await transaction((tx) => prepare(tx, job, c));
}
test("notification activation fails closed for missing approval or recipient mismatch", () => {
  assert.equal(config({}), null);
  for (const key of Object.keys(env).filter((k) => k !== "WA_ENABLED"))
    assert.throws(() => config({ ...env, [key]: "" }));
  assert.throws(() => config({ ...env, WA_VERIFIED_OWNER: "other" }));
});
test("mock concurrent obligation consumers enqueue once and acknowledge atomically", async () => {
  assert.deepEqual(await Promise.all([transaction(enqueue), transaction(enqueue)]), [1, 0]);
  assert.equal(pending, false);
  assert.equal(n.allocationId, "a");
  assert.equal(n.events.length, 1);
});
test("historical allocations with cleared obligation are untouched", async () => {
  pending = false;
  assert.equal(await transaction(enqueue), 0);
  assert.equal(n, null);
});
test("failed acknowledgement rolls back queued notification", async () => {
  fail = true;
  await assert.rejects(transaction(enqueue));
  assert.equal(n, null);
  assert.equal(pending, true);
});
test("mock simultaneous claims exclude an active lease and fence expired claimant", async () => {
  await transaction(enqueue);
  const [first, second] = await Promise.all([transaction(claim), transaction(claim)]);
  assert.equal(second, null);
  n.leaseUntil = new Date(0);
  const winner = await transaction(claim);
  assert.equal(await prepare(db, first, c), undefined);
  assert.ok(await prepare(db, winner, c));
  assert.equal(n.attempts, 1);
});
test("expired send is review-only and never returned for automatic resend", async () => {
  await start();
  n.leaseUntil = new Date(0);
  await claim(db);
  assert.equal(n.status, "REVIEW");
});
test("refund after claim blocks provider handoff", async () => {
  await transaction(enqueue);
  const job = await transaction(claim);
  o.payments[0].status = "REFUNDED";
  assert.equal(await prepare(db, job, c), undefined);
  assert.equal(n.status, "REVIEW");
});
test("mock template uses approved owner, historical quantities and integer paise", async () => {
  const result = await send(c, o, "n", async (url, init) => {
    assert.match(String(url), /^https:\/\/graph\.facebook\.com\//);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.to, env.WA_OWNER);
    assert.equal(body.template.name, "paid");
    const fields = body.template.components[0].parameters.map((v: any) => v.text);
    assert.match(fields[1], /2L x 2/);
    assert.equal(fields[5], "3110");
    assert.match(fields[8], /Private house/);
    return Response.json({ messages: [{ id: "wamid.example" }] });
  });
  assert.equal(result.status, "ACCEPTED");
});
test("timeouts, malformed success and provider errors require reconciliation", async () => {
  for (const transport of [
    async () => {
      throw Error("private");
    },
    async () => Response.json({}),
    async () => Response.json({ error: { code: 190 } }, { status: 500 }),
  ])
    assert.deepEqual(await send(c, o, "n", transport), { status: "REVIEW" });
});
test("explicit template rejection is safe to retry", async () => {
  assert.equal(
    (await send(c, o, "n", async () => Response.json({ error: { code: 132001 } }, { status: 400 })))
      .status,
    "FAILED",
  );
});
test("deduplicated signed delivery never regresses to sent", async () => {
  await start();
  await transition(db, n, "ACCEPTED", { providerId: "wamid.example" });
  const event = { id: n.providerId, recipient_id: env.WA_OWNER, status: "delivered" as const };
  await record(db, event);
  const length = n.events.length;
  await record(db, event);
  await record(db, { ...event, status: "sent" });
  assert.equal(n.status, "DELIVERED");
  assert.equal(n.events.length, length);
});
test("webhook authenticates exact bytes and rejects forged body", () => {
  const b = Buffer.from("test"),
    sig = "sha256=" + createHmac("sha256", env.WA_APP_SECRET).update(b).digest("hex");
  assert.ok(signed(b, sig, env.WA_APP_SECRET));
  assert.ok(!signed(Buffer.from("other"), sig, env.WA_APP_SECRET));
  assert.ok(!signed(b, undefined, env.WA_APP_SECRET));
});
test("mismatched recipient cannot record delivery", async () => {
  await start();
  await transition(db, n, "ACCEPTED", { providerId: "wamid.example" });
  await record(db, { id: n.providerId, recipient_id: "wrong", status: "delivered" });
  assert.equal(n.status, "ACCEPTED");
  assert.equal(n.recipient, digest(env.WA_OWNER));
});
test("retry version and key prevent double enqueue and produce one audit", async () => {
  await start();
  await transition(db, n, "FAILED", { error: "REJECTED" });
  const input = { orderId: o.orderNumber, key: "retry", version: 2 };
  await requeue(db, input, "admin");
  await requeue(db, input, "admin");
  assert.equal(n.status, "PENDING");
  assert.equal(audit.length, 1);
});
test("accepted or ambiguous sends cannot be manually retried", async () => {
  await start();
  for (const status of ["REVIEW", "ACCEPTED", "DELIVERED", "FAILED"]) {
    n.status = status;
    n.providerId = "wamid.example";
    await assert.rejects(requeue(db, { orderId: o.orderNumber, key: "retry", version: 2 }, "admin"));
  }
});

test("paid inbox is private, paged and read changes are idempotent",async()=>{
  const path="admin/notifications/inbox";
  const { subscribeInbox } = await import("../notifications/inbox-events.js");
  const signals: (string|undefined)[] = [];
  const unsubscribe = subscribeInbox(owner => signals.push(owner));
  assert.equal((await call(path)).data.unread,0);
  await start();
  const initial = await call(path);
  assert.equal(initial.data.unread,1);
  assert.equal(initial.data.items.length,1);
  assert.doesNotMatch(initial.text,/Private house|gateway|token/i);
  for (const read of [true,true,false,false]) {
    assert.equal((await call(path,{id:"n",read})).status,200);
    const next = (await call(path)).data;
    assert.equal(next.unread,read?0:1);
    assert.equal(next.items[0].read,read);
  }
  unsubscribe();
  assert.deepEqual(signals,["admin","admin","admin","admin"]);
  assert.equal((await call(path+"?page=0")).status,400);
  assert.equal((await call(path,{id:"n",read:true,adminId:"other"})).status,400);
});
test("anonymous access denied across business routes", async () => {
  for (const route of ["payments", "notifications", "notifications/inbox", "notifications/inbox/stream", "notifications/push", "reports", "exports/orders", "settings"])
    assert.equal((await call("admin/" + route, undefined, { Cookie: "" })).status, 401);
});
test("forbidden role, missing CSRF and foreign origin cannot mutate", async () => {
  for (const path of ["payments/p/review", "notifications/retry", "notifications/inbox", "notifications/push", "settings"]) {
    assert.equal((await call("admin/" + path, {}, { "X-Admin-CSRF": "" })).status, 403);
    assert.equal((await call("admin/" + path, {}, { Origin: "https://other.test" })).status, 403);
  }
  role = "forbidden";
  assert.equal((await call("admin/notifications/push", {})).status, 403);
  assert.equal((await call("admin/reports")).status, 403);
});
test("payment review writes audit only and rejects mark-paid payload", async () => {
  const before = structuredClone(o);
  assert.equal((await call("admin/payments/p/review", { status: "CAPTURED" })).status, 400);
  assert.equal((await call("admin/payments/p/review", { reason: "ESCALATED" })).status, 200);
  assert.deepEqual(o, before);
  assert.equal(audit.length, 1);
});
test("created, authorized, failed, refunded and unallocated records remain distinct", () => {
  for (const status of ["CREATED", "AUTHORIZED", "FAILED", "REFUNDED"]) {
    o.payments[0].status = status;
    o.payments[0].captures = [];
    o.paymentAllocation = null;
    const row = ledger(o)[0];
    assert.equal(row.status, status);
    assert.equal(row.allocated, false);
  }
});
test("pending refunds and amount mismatches block clear revenue", () => {
  const c = o.payments[0].captures[0];
  c.amountPaise++;
  c.refunds.push({ gatewayStatus: "PENDING" });
  assert.deepEqual(ledger(o)[0].problems, ["Amount mismatch", "Pending refund"]);
  assert.equal(report([o], r).gross, 0);
});
test("late payment with expired hold remains unresolved", () => {
  o.paymentAllocation = null;
  o.stockReservations[0].status = "EXPIRED";
  o.payments[0].captures[0].reconciliationStatus = "LATE_PAYMENT_REVIEW";
  assert.deepEqual(ledger(o)[0].problems, [
    "Late capture",
    "Expired reservation",
    "Unallocated capture",
  ]);
});
test("duplicate captures counted once each and never duplicate allocated revenue", () => {
  const c = o.payments[0].captures[0];
  o.payments[0].captures.push({ ...c, id: "c2", gatewayPaymentId: "pay_2" });
  const data = report([o, o], r);
  assert.equal(data.captureActivity, 6220);
  assert.equal(data.allocatedRevenue, 3110);
  assert.equal(data.count, 0);
  assert.equal(compatible(ledger(o))[0].issue, "Duplicate payment");
});
test("IST midnight uses inclusive start and exclusive end", () => {
  const c = o.payments[0].captures[0];
  for (const [offset, count] of [
    [-1, 0],
    [0, 1],
    [86399999, 1],
    [86400000, 0],
  ]) {
    c.gatewayCreatedAt = new Date(+now + offset);
    assert.equal(report([o], r).count, count);
  }
});
test("Monday weekly, monthly and custom grouping match owner definitions", () => {
  for (const [interval, label] of [
    ["Weekly", "2026-12-21"],
    ["Monthly", "2026-12"],
    ["Custom", "2026-12-21 / 2026-12-21"],
  ])
    assert.equal(report([o], range.parse({ ...r, interval })).periods[0].label, label);
});
test("multiple items preserve paise, fulfilment and separate shipping and tax", () => {
  const data = report([o, o], r);
  assert.equal(data.captured, 3110);
  assert.equal(data.gross, 3000);
  assert.equal(data.count, 1);
  assert.equal(data.shipping, 100);
  assert.equal(data.tax, 10);
  assert.equal(data.products[0].units, 3);
  assert.equal(data.variants.length, 2);
  assert.deepEqual(data.fulfilment, [["Awaiting packing", 1]]);
  assert.equal(data.netCollected, null);
  assert.equal(data.netMerchandise, null);
});
test("verified processed refunds follow capture cohort and separate observation date", () => {
  const f = {
    gatewayRefundId: "r",
    amountPaise: 200,
    gatewayStatus: "PROCESSED",
    currency: "INR",
    processedAt: new Date(+now + 86400000),
  };
  o.payments[0].captures[0].refunds.push(f, f, {
    ...f,
    gatewayRefundId: "r2",
    gatewayStatus: "PENDING",
  });
  const data = report([o], r);
  assert.equal(data.processedRefundsByCapture, 200);
  assert.equal(data.processedRefundsByObservation, 0);
  assert.equal(
    report([o], range.parse({ from: "2026-12-22", to: "2026-12-22" })).processedRefundsByObservation,
    200,
  );
});
test("reports include current available, reserved and low-stock threshold", async () => {
  const result = await call("admin/reports?from=2026-12-21&to=2026-12-21");
  assert.deepEqual(result.data.stock, [
    { sku: "S1", available: 2, reserved: 3, threshold: 2, low: true },
  ]);
});
test("exports reject invalid dates, oversized windows and unrecognized names", async () => {
  for (const query of [
    "",
    "?from=2026-02-29&to=2026-03-01",
    "?from=2024-01-01&to=2026-01-01",
    "?from=2026-01-02&to=2026-01-01",
  ])
    assert.equal((await call("admin/exports/orders" + query)).status, 400);
  assert.equal((await call("admin/exports/credentials?from=2026-01-01&to=2026-01-02")).status, 400);
});
test("CSV escapes quotes, CRLF, Unicode formula prefixes and enforces size", () => {
  assert.equal(
    csv([
      ["a", "b"],
      ['x"y', " =HYPERLINK()"],
    ]),
    '"a","b"\r\n"x""y","\' =HYPERLINK()"',
  );
  for (const prefix of ["\t", "\r", "\n", "\u200B=", "+", "-", "@", "\uFF1D"])
    assert.ok(csv([[prefix + "danger"]]).startsWith("\"'"));
  assert.throws(() => csv(Array(2002).fill(["x"])));
});
test("payment export excludes address and credential fields", async () => {
  const response = await call("admin/exports/payments?from=2026-12-21&to=2026-12-21");
  assert.equal(response.status, 200);
  assert.match(response.text, /pay_1/);
  assert.doesNotMatch(response.text, /Private|gatewaySignature|payload|token/);
});
test("settings preserve protected policies and publish only approved fields", async () => {
  const initial = (await call("admin/settings")).data;
  const input = {
    revision: 0,
    data: {
      ...initial.data,
      business: "Private",
      address: "Private",
      policy: "Private",
      homepage: "Our oils",
    },
  };
  assert.equal((await call("admin/settings", input)).status, 200);
  assert.equal((await call("admin/settings", input)).status, 409);
  const published = await call("settings");
  assert.equal(published.data.data.policies.cod, false);
  assert.equal(published.data.data.policies.statutoryRemedies, true);
  assert.equal(published.data.data.homepage, "Our oils");
  assert.doesNotMatch(published.text, /Private|stock|WA_TOKEN/);
});
test("unsafe social links, scripts, policy overrides and secret settings rejected", async () => {
  const initial = (await call("admin/settings")).data.data;
  for (const patch of [
    { youtube: "javascript:alert(1)" },
    { instagram: "https://instagram.com.evil.test/x" },
    { instagram: "https://user@instagram.com/user" },
    { description: "<script>" },
    { cod: true },
    { WA_TOKEN: "x" },
    { phone: "12" },
  ])
    assert.ok(!preferences.safeParse({ ...initial, ...patch }).success);
});
test("adapter payment and notification history distinguish acceptance and delivery", async () => {
  await start();
  await transition(db, n, "ACCEPTED", { providerId: "wamid.example" });
  const payments = await call("admin/payments?view=adapter");
  assert.equal(payments.data[0].state, "Captured");
  const response = await call("admin/notifications?view=adapter");
  assert.deepEqual(
    response.data.data[0].history.map((e: any) => e.state),
    ["Queued", "Sent"],
  );
  assert.doesNotMatch(response.text, /Private|wamid|recipient|template/);
});

test("payment hold can only be requeued after clearance and before provider handoff", async () => {
  await transaction(enqueue);
  const job = await transaction(claim);
  o.payments[0].reconciliationStatus = "PENDING_REVIEW";
  await prepare(db, job, c);
  const retry = { orderId: o.orderNumber, key: "held", version: 2 };
  await assert.rejects(requeue(db, retry, "admin"));
  o.payments[0].reconciliationStatus = "RESOLVED";
  await requeue(db, retry, "admin");
  assert.equal(n.status, "PENDING");
  assert.equal(n.attempts, 0);
});
test("signed provider webhook validates raw bytes and deduplicates delivery", async () => {
  await start();
  await transition(db, n, "ACCEPTED", { providerId: "wamid.example" });
  const old = { ...process.env };
  try {
    Object.assign(process.env, env);
    const body = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: c.WA_PHONE_ID },
                statuses: [{ id: n.providerId, status: "delivered", recipient_id: c.WA_OWNER }],
              },
            },
          ],
        },
      ],
    };
    const headers = {
      "X-Hub-Signature-256":
        "sha256=" + createHmac("sha256", c.WA_APP_SECRET).update(JSON.stringify(body)).digest("hex"),
    };
    assert.equal((await call("webhooks/whatsapp", body)).status, 403);
    assert.equal((await call("webhooks/whatsapp", body, headers)).status, 200);
    assert.equal((await call("webhooks/whatsapp", body, headers)).status, 200);
    assert.equal(n.events.filter((e: any) => e.status === "DELIVERED").length, 1);
  } finally {
    for (const k of Object.keys(env))
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
  }
});
test("summary separates capture activity from allocation business dates", async () => {
  o.paymentAllocation.allocatedAt = new Date(+now + 86400000);
  const result = await call("admin/payments/summary?from=2026-12-21&to=2026-12-21");
  assert.equal(result.data.byCapture.paise, 3110);
  assert.equal(result.data.byAllocation.paise, 0);
});
test("settings audit failure rolls back content", async () => {
  const input = (await call("admin/settings")).data;
  fail = true;
  assert.equal((await call("admin/settings", input)).status, 503);
  assert.equal(saved, null);
});

test("disabled batch consumes durable obligation without claiming a send", async () => {
  await batch(null, new AbortController().signal);
  assert.equal(n.status, "PENDING");
  assert.equal(n.attempts, 0);
});
test("shutdown before batch starts leaves allocation pending", async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  await batch(c, ctrl.signal);
  assert.equal(pending, true);
});
for (const kind of ["orders", "sales", "inventory", "movements"])
  test(kind + " export excludes private values and records audit", async () => {
    const result = await call("admin/exports/" + kind + "?from=2026-12-21&to=2026-12-21");
    assert.equal(result.status, 200);
    assert.doesNotMatch(result.text, /Private|gatewaySignature|WA_TOKEN|recipient|customerMobile/i);
    assert.equal(audit[0].action, "CSV_EXPORT");
  });
test("ambiguous provider outcome without a reference is not safe for manual retry", async () => {
  await start();
  await transition(db, n, "REVIEW", { error: "AMBIGUOUS" });
  await assert.rejects(requeue(db, { orderId: o.orderNumber, key: "retry", version: 2 }, "admin"));
});

test("audit history filters exact values and IST dates, paginates and omits private metadata", async () => {
  for (const id of ["a", "b", "c", "d"])
    audit.push({
      id,
      adminId: "admin",
      entityId: "1",
      entityType: "BusinessSettings",
      action: id === "b" ? "OTHER" : "SETTINGS_UPDATED",
      createdAt: id === "c" ? new Date(+now - 1) : now,
      metadata: { note: "Private" },
      admin: { passwordHash: "secret" },
    });
  const path =
    "admin/audit?limit=1&adminId=admin&entityType=BusinessSettings&entityId=1&action=SETTINGS_UPDATED&from=2026-12-21&to=2026-12-21";
  const first = await call(path);
  assert.equal(first.status, 200);
  assert.equal(first.data.nextPage, 2);
  assert.deepEqual(
    first.data.data.map((v: any) => v.id),
    ["a"],
  );
  assert.doesNotMatch(first.text, /Private|metadata|secret|passwordHash/);
  const last = await call(path + "&page=2");
  assert.equal(last.data.nextPage, null);
  assert.equal(last.data.data[0].id, "d");
});
test("audit filters reject malformed, incomplete and oversized ranges or pages", async () => {
  for (const query of [
    "limit=101",
    "page=0",
    "action=OWNER_*",
    "metadata=x",
    "from=2026-12-21",
    "from=2024-01-01&to=2026-01-01",
    "action=A&action=B",
  ])
    assert.equal((await call("admin/audit?" + query)).status, 400);
});
test("audit history requires an authenticated owner and approved origin", async () => {
  assert.equal((await call("admin/audit", undefined, { Cookie: "" })).status, 401);
  assert.equal((await call("admin/audit", undefined, { Origin: "null" })).status, 403);
  role = "forbidden";
  assert.equal((await call("admin/audit")).status, 403);
});
test("shared admin rate limit covers audit and settings with no-store denials", async () => {
  for (let i = 0; i < 90; i++) assert.equal((await call("admin/audit")).status, 200);
  assert.equal((await call("admin/settings")).status, 429);
});
test("mock competing settings edits accept one revision and audit each successful mutation once", async () => {
  const initial = (await call("admin/settings")).data;
  for (const field of ["business", "address", "email", "phone"]) assert.equal(initial.data[field], "");
  const created = await call("admin/settings", initial);
  assert.equal(created.status, 200);
  const results = await Promise.all(
    ["Store A", "Store B"].map((store) =>
      call("admin/settings", {
        revision: 1,
        data: { ...initial.data, store },
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(saved.revision, 2);
  assert.equal(saved.content.store, results.find((r) => r.status === 200)!.data.data.store);
  assert.deepEqual(
    audit.map((e) => [e.adminId, e.action, e.metadata]),
    [
      ["admin", "SETTINGS_UPDATED", { revision: 1 }],
      ["admin", "SETTINGS_UPDATED", { revision: 2 }],
    ],
  );
});
test("settings reject tariff, activation and business policy overrides without writing", async () => {
  const initial = (await call("admin/settings")).data;
  for (const key of [
    "policies",
    "rates",
    "shippingTariff",
    "WA_ENABLED",
    "freeShipping",
    "statutoryRemedies",
    "pickup",
    "emi",
    "otp",
  ])
    assert.equal(
      (await call("admin/settings", { revision: 0, data: { ...initial.data, [key]: true } })).status,
      400,
    );
  assert.equal(saved, null);
  assert.equal(audit.length, 0);
});
test("unknown failed notification outcomes cannot be reclaimed or manually retried", async () => {
  await start();
  await transition(db, n, "FAILED", { error: null });
  assert.equal(await claim(db), null);
  await assert.rejects(requeue(db, { orderId: o.orderNumber, key: "unclear", version: 2 }, "admin"));
});
test("contradictory provider success and error indicators require review", async () => {
  const result = await send(c, o, "n", async () =>
    Response.json({ messages: [{ id: "wamid.test" }], error: { code: 190 } }),
  );
  assert.equal(result.status, "REVIEW");
});
test("retry audit failure rolls back the status and key without leaking exception text", async () => {
  await start();
  await transition(db, n, "FAILED", { error: "REJECTED" });
  fail = true;
  const before = structuredClone(n);
  await assert.rejects(transaction(tx => requeue(tx,{orderId:o.orderNumber,key:"once",version:2},"admin")));
  const response = await call("admin/notifications/retry", {
    orderId: o.orderNumber,
    key: "once",
    version: 2,
  });
  assert.equal(response.status, 410);
  assert.doesNotMatch(response.text, /private|stack/i);
  assert.deepEqual(n, before);
});
test("auth endpoints reject unrecognized query and logout fields", async () => {
  assert.equal((await call("admin/session?unexpected=1")).status, 400);
  assert.equal((await call("admin/logout", { unexpected: 1 })).status, 400);
});
