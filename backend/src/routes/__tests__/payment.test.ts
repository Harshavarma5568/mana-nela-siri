import { subscribeInbox } from "../../notifications/inbox-events.js";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import express from "express";
import { paymentAccess } from "../../services/payment-access.js";

const secret = randomBytes(32).toString("hex");
process.env.GUEST_PAYMENT_SECRET = randomBytes(32).toString("hex");
process.env.RAZORPAY_CHECKOUT_METHODS = "upi,card,netbanking";
const env = { RAZORPAY_KEY_ID: "public", RAZORPAY_KEY_SECRET: secret };
const start = { orderId: "o", method: "upi", key: "retry" };
const lookup = { orderId: "o", gatewayOrderId: "order_1" };
const callback = (id = "pay_1") => ({
  orderId: "o", razorpayOrderId: "order_1", razorpayPaymentId: id,
  razorpaySignature: createHmac("sha256", secret).update("order_1|" + id).digest("hex"),
});
const item = { productVariantId: "v", quantity: 1 };
function fixture() {
  return {
    order: { id: "o", orderNumber: "MNS-1", totalPaise: 12345, subtotalPaise: 10000,
      taxPaise: 0, shippingFeePaise: 2345, status: "PENDING_PAYMENT", items: [item],
      stockReservations: [{ ...item, id: "r", status: "ACTIVE", expiresAt: new Date(Date.now() + 300000) }],
      paymentAllocation: null as any, payments: [] as any[] },
    gateway: { status: "captured", captured: true, method: "upi", order_id: "order_1",
      amount: 12345, currency: "INR", created_at: 123, refund_status: null },
    refunds: [] as any[], response: [] as any[], lose: false, creates: 0, fetches: 0, consumes: 0,
  };
}
let state = fixture();
const payment = () => state.order.payments[0];
const hold = () => state.order.stockReservations[0];
const captures = (): any[] => payment()?.captures ?? [];
function update(row: any, {where, data}: any) {
  if (!row || !Object.entries(where).every(([k,v]: [string,any]) =>
    v?.in ? v.in.includes(row[k]) : row[k] === v)) return { count: 0 };
  Object.assign(row, data);
  return { count: 1 };
}
const db = {
  $queryRaw: (sql: TemplateStringsArray) => sql.join("").includes("clock_timestamp")
    ? [{now:new Date()}] : [{id:"o"}],
  order: {
    findUnique: ({where}: any) => where.id === "o" ? structuredClone(state.order) : null,
    updateMany: (args: any) => update(state.order, args),
  },
  payment: {
    create({data}: any) {
      assert.equal(payment(), undefined);
      state.order.payments.push({...data, captures:[], gatewayPaymentId:null, gatewayOrderId:null,
        reconciliationStatus:"NOT_REQUIRED"});
    },
    findUnique({where}: any) {
      const p = payment();
      return p && (where.id === p.id || where.gatewayOrderId === p.gatewayOrderId)
        ? {...p, order:{totalPaise:state.order.totalPaise}} : null;
    },
    updateMany: (args: any) => update(payment(), args),
    update: (args: any) => update(payment(), args),
  },
  paymentCapture: {
    findUnique({where}: any) {
      const c = captures().find(row => row.id === where.id || row.gatewayPaymentId === where.gatewayPaymentId);
      return c ? {...c, payment:payment()} : null;
    },
    upsert({create}: any) {
      const existing = captures().find(c => c.gatewayPaymentId === create.gatewayPaymentId);
      if (existing) return existing;
      const c = {...create, id:"c" + captures().length, recordedAt:new Date(), refunds:[]};
      captures().push(c);
      return c;
    },
    update: (args: any) => update(captures().find(c => c.id === args.where.id), args),
  },
  orderPaymentAllocation: {
    findUnique: () => state.order.paymentAllocation,
    create({data}: any) {
      assert.equal(state.order.paymentAllocation,null);
      return state.order.paymentAllocation = {...data,id:"a"};
    },
  },
  stockReservation: {
    findMany: () => state.order.stockReservations,
    updateMany({where,data}: any) {
      if (hold().status !== where.status || hold().expiresAt <= where.expiresAt.gt) return {count:0};
      Object.assign(hold(),data);
      state.consumes++;
      return {count:1};
    },
  },
  webhookEvent: { findUnique: () => ({
    provider:"RAZORPAY", eventType:"payment.captured",
    payload:{payment:{entity:{id:"pay_1",order_id:"order_1"}}},
  }) },
};
// Model serial transactions. No sockets to a database or payment provider.
let tail = Promise.resolve();
const prisma = { ...db, $transaction(work: (tx: typeof db) => Promise<unknown>) {
  const result = tail.then(() => work(db));
  tail = result.then(() => {}, () => {});
  return result;
} };
const razorpay = {
  orders: {
    async create(data: any) {
      state.creates++;
      assert.deepEqual(data, {receipt:payment().id, amount:12345, currency:"INR", partial_payment:false});
      const result = {...data, id:"order_1", status:"created", amount_paid:0};
      state.response = [result];
      if (state.lose) throw Error("private upstream response");
      return result;
    },
    async all({receipt}: any) {
      assert.equal(receipt,payment().id);
      return {items:state.response};
    },
  },
  payments: {
    async fetch(id: string) { state.fetches++; return {id, ...state.gateway}; },
    async fetchMultipleRefund() { return {items:state.refunds}; },
  },
};
function replace(name: string, namedExports: Record<string,unknown>) {
  mock.module(new URL("../../config/" + name + ".ts",import.meta.url), {namedExports});
}
replace("prisma",{prisma});
replace("env",{env});
replace("razorpay",{razorpay,razorpayConfigured:true});
const { processRazorpayWebhookEvent } = await import("../../workers/webhook-processor.service.js");
const { default: router } = await import("../payment.routes.js");
const app = express();
let client = 0;
app.use((req,_res,next) => {
  Object.defineProperty(req,"ip",{value:"192.0.2." + client});
  next();
});
app.use("/api/payments",router);
const server = app.listen(0,"127.0.0.1");
test.before(async () => { if (!server.listening) await once(server,"listening"); });
test.after(() => { server.close(); });
test.beforeEach(() => {
  client++;
  state = fixture();
  env.RAZORPAY_KEY_SECRET = secret;
});
const token = () => paymentAccess("o",hold().expiresAt).paymentToken!;
async function call(path: string, body: unknown, expected = 200, bearer = token()) {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  // Isolate the per-IP rate limit between synthetic clients.
  const res = await fetch("http://127.0.0.1:" + address.port + "/api/payments/" + path, {
    method: body ? "POST" : "GET",
    headers: {Authorization:"Bearer " + bearer, "Content-Type":"application/json"},
    body: JSON.stringify(body),
  });
  const text = await res.text();
  assert.equal(res.status,expected,text);
  assert.equal(res.headers.get("cache-control"),"no-store");
  assert.ok(!text.includes(secret) && !text.includes("private"));
  return JSON.parse(text);
}
const begin = () => call("initiate",start);
const verify = () => call("verify",callback());

test("frontend session envelope, authoritative paise and stable replay", async () => {
  const [one,two] = await Promise.all([begin(),begin()]);
  assert.equal(state.creates,1);
  assert.equal(one.data.reference,two.data.reference);
  assert.equal(one.data.orderNumber,"MNS-1");
  assert.equal(one.data.gatewayOrderId,lookup.gatewayOrderId);
  assert.equal(one.data.amountPaise,12345);
  assert.equal(one.data.paymentStatus,"PENDING");
  assert.equal(one.data.reconciliationStatus,"CLEAR");
  assert.equal(one.data.expiresAt,one.data.reservationExpiresAt);
  assert.equal(one.data.method,"upi");
  await call("initiate",{...start,method:"card"},409);
  await call("initiate",{...start,key:"other"},409);
  assert.equal(state.creates,1);
});

test("guest scope, expiry and strict input", async () => {
  await call("initiate",start,403,"invalid");
  await call("initiate",start,403,paymentAccess("other",hold().expiresAt).paymentToken);
  await call("initiate",start,403,paymentAccess("o",new Date(0)).paymentToken);
  await call("initiate",{...start,amountPaise:1},400);
  await call("verify",{...callback(),status:"captured"},400);
  await call("status",lookup,403,"bad");
  assert.equal(state.creates,0);
});

test("unconfigured and unsupported methods fail closed", async () => {
  for (const method of ["qr","link","emi","cod","wallet"]) {
    assert.equal((await call("initiate",{...start,method},409)).code,"METHOD_UNAVAILABLE");
  }
  env.RAZORPAY_KEY_SECRET = "";
  await call("initiate",start,503);
  assert.equal(state.creates,0);
});

test("ambiguous create only recovers a single matching receipt", async () => {
  state.lose = true;
  await call("initiate",start,503);
  const [remote] = state.response;
  for (const response of [[],[remote,remote],[{...remote,amount:1}],[{...remote,receipt:"other"}]]) {
    state.response = response;
    await call("initiate",start,409);
  }
  state.response = [remote];
  assert.equal((await begin()).data.gatewayOrderId,"order_1");
  assert.equal(state.creates,1);
});

test("paid recovery stays blocked until reconciliation", async () => {
  state.lose = true;
  await call("initiate",start,503);
  state.response[0].status = "paid";
  await call("initiate",start,409);
  await call("initiate",start,409);
  assert.equal((await call("status",lookup)).data.reconciliationStatus,"REQUIRED");
});

test("signature and mapping verified before gateway access", async () => {
  await begin();
  await call("verify",{...callback(),razorpaySignature:"0".repeat(64)},400);
  await call("verify",{...callback(),razorpayOrderId:"order_other"},400);
  await call("status",{...lookup,gatewayOrderId:"order_other"},409);
  await call("verify",{...callback(),orderId:"other"},400,paymentAccess("other",hold().expiresAt).paymentToken);
  assert.equal(state.fetches,0);
});

for (const patch of [{amount:1},{currency:"USD"},{order_id:"order_other"},{id:"pay_wrong"}]) {
  test("gateway mismatch " + Object.keys(patch)[0], async () => {
    await begin();
    Object.assign(state.gateway,patch);
    await call("verify",callback(),400);
    assert.equal(captures().length,0);
    assert.equal(state.consumes,0);
  });
}

test("failed and authorized attempts leave the original obligation retryable", async () => {
  await begin();
  for (const status of ["authorized","failed"]) {
    Object.assign(state.gateway,{status,captured:false});
    await call("verify",callback("pay_" + status),409);
    assert.equal(state.consumes,0);
    await begin();
  }
  Object.assign(state.gateway,{status:"captured",captured:true});
  assert.equal((await verify()).data.paymentStatus,"CAPTURED");
  assert.equal(state.creates,1);
});

test("verification and webhook race share one capture, allocation and consumption", async t => {
  let signals = 0;
  const unsubscribe = subscribeInbox(() => { signals++; });
  t.after(() => {unsubscribe();});
  await begin();
  await Promise.all([verify(),processRazorpayWebhookEvent("event")]);
  const replay = (await verify()).data;
  assert.equal(signals,1);
  assert.equal(replay.paymentStatus,"CAPTURED");
  assert.equal(replay.orderStatus,"CONFIRMED");
  assert.equal(replay.gatewayPaymentId,"pay_1");
  assert.ok(Date.parse(replay.capturedAt) <= Date.parse(replay.serverTime));
  assert.equal(captures().length,1);
  assert.equal(state.consumes,1);
  assert.equal((await call("status",lookup)).data.reconciliationStatus,"CLEAR");
});

test("paid notification intent stays unique and payment confirmation survives fulfilment", async () => {
  await begin();
  await verify();
  const allocation = state.order.paymentAllocation;
  assert.equal(allocation.paidNoticePending,true);
  allocation.paidNoticePending = false;
  state.order.status = "SHIPPED";
  await processRazorpayWebhookEvent("event");
  assert.equal(state.order.paymentAllocation,allocation);
  assert.equal(allocation.paidNoticePending,false);
  const result = (await call("status",lookup)).data;
  assert.equal(result.paymentStatus,"CAPTURED");
  assert.equal(result.orderStatus,"CONFIRMED");
  assert.equal(state.order.status,"SHIPPED");
});

test("second capture requires review without second allocation", async () => {
  await begin();
  await verify();
  const duplicate = await call("verify",callback("pay_2"));
  assert.equal(duplicate.data.reconciliationStatus,"REQUIRED");
  assert.equal(captures()[1].reconciliationStatus,"DUPLICATE_REVIEW");
  assert.equal(state.consumes,1);
});

test("expired holds block initiation but preserve late captures", async () => {
  await begin();
  hold().expiresAt = new Date(Date.now()-1000);
  await call("initiate",start,409);
  assert.equal((await call("status",lookup)).data.orderStatus,"EXPIRED");
  assert.equal((await verify()).data.reconciliationStatus,"REQUIRED");
  assert.equal(state.order.status,"PAYMENT_REVIEW");
  assert.equal(state.consumes,0);
});

test("unapproved channel capture cannot confirm an order", async () => {
  await begin();
  state.gateway.method = "emi";
  assert.equal((await verify()).data.reconciliationStatus,"REQUIRED");
  assert.equal(state.consumes,0);
});

test("foreign refund blocks allocation after durable capture recording", async () => {
  await begin();
  state.refunds.push({payment_id:"pay_other",amount:123});
  await call("verify",callback(),503);
  assert.equal(captures().length,1);
  assert.equal((await call("status",lookup)).data.reconciliationStatus,"REQUIRED");
  assert.equal(state.consumes,0);
});

test("rate limit stops repeated initiation", async () => {
  for (let i=0;i<15;i++) await begin();
  await call("initiate",start,429);
  assert.equal(state.creates,1);
});


test("capabilities require explicit activation and exclude standalone channels", async () => {
  const response = await call("capabilities",undefined);
  assert.deepEqual(response.data,{upi:true,card:true,netbanking:true,wallet:false,
    qr:false,link:false,cod:false,emi:false});
  env.RAZORPAY_KEY_SECRET = "";
  assert.ok(Object.values((await call("capabilities",undefined)).data).every(v => v === false));
});

test("no gateway create on expired or incomplete reservations", async () => {
  hold().expiresAt = new Date(Date.now()-1);
  assert.equal(state.order.status,"PENDING_PAYMENT");
  assert.equal(hold().status,"ACTIVE");
  assert.equal((await call("initiate",start,409)).code,"ORDER_NOT_PAYABLE");
  assert.equal(payment(),undefined);
  assert.equal(state.creates,0);
  hold().expiresAt = new Date(Date.now()+300000);
  hold().quantity++;
  await call("initiate",start,409);
  assert.equal(state.creates,0);
});

test("partial refund summary requires reconciliation without allocation", async () => {
  await begin();
  Object.assign(state.gateway,{amount_refunded:10,refund_status:"partial"});
  assert.equal((await verify()).data.reconciliationStatus,"REQUIRED");
  assert.equal(captures()[0].reconciliationStatus,"REFUND_PENDING");
  assert.equal(state.consumes,0);
});

test("a locally recorded refund blocks allocation even when a later gateway page is empty", async () => {
  await begin();
  state.refunds.push({payment_id:"pay_other",amount:123});
  await call("verify",callback(),503);
  state.refunds = [];
  captures()[0].refunds.push({gatewayStatus:"PROCESSED",reconciliationStatus:"PENDING_REVIEW"});
  assert.equal((await verify()).data.reconciliationStatus,"REQUIRED");
  assert.equal(state.consumes,0);
});

// Unified Razorpay checkout keeps the gateway order unique and its scope immutable.
for (const method of ["upi", "card", "netbanking"]) {
  test("unified checkout accepts verified " + method + " and allocates once", async () => {
    const request = { ...start, method: "checkout" };
    const one = await call("initiate", request);
    const two = await call("initiate", request);
    assert.equal(one.data.reference, two.data.reference);
    assert.match(one.data.reference, /^p2_7_[a-f0-9]{24}$/);
    assert.deepEqual(one.data.allowedMethods, ["upi","card","netbanking"]);
    assert.equal(state.creates, 1);
    await call("initiate", start, 409);
    state.gateway.method = method;
    assert.equal((await verify()).data.paymentStatus, "CAPTURED");
    assert.equal((await verify()).data.orderStatus, "CONFIRMED");
    assert.equal(state.consumes, 1);
    assert.equal(captures().length, 1);
  });
}

test("unified checkout cannot expand after creation or accept disabled capture", async () => {
  const previous = process.env.RAZORPAY_CHECKOUT_METHODS;
  try {
    process.env.RAZORPAY_CHECKOUT_METHODS = "card";
    const request = { ...start, method: "checkout" };
    const session = await call("initiate", request);
    assert.match(session.data.reference, /^p2_2_[a-f0-9]{24}$/);
    assert.deepEqual(session.data.allowedMethods, ["card"]);
    process.env.RAZORPAY_CHECKOUT_METHODS = "upi,card,netbanking";
    assert.equal((await call("initiate", request, 409)).code, "SESSION_CONFLICT");
    state.gateway.method = "upi";
    assert.equal((await verify()).data.reconciliationStatus, "REQUIRED");
    assert.equal(state.consumes, 0);
    assert.equal(captures().length, 1);
  } finally {
    if (previous === undefined) delete process.env.RAZORPAY_CHECKOUT_METHODS;
    else process.env.RAZORPAY_CHECKOUT_METHODS = previous;
  }
});

test("unified checkout blocks unapproved EMI and keeps capture for reconciliation", async () => {
  await call("initiate", { ...start, method: "checkout" });
  state.gateway.method = "emi";
  assert.equal((await verify()).data.reconciliationStatus, "REQUIRED");
  assert.equal(captures().length, 1);
  assert.equal(state.consumes, 0);
});

test("free shipping with authoritative total is payable and verifies", async () => {
  state.order.shippingFeePaise = 0;
  state.order.subtotalPaise = state.order.totalPaise;
  const session = await call("initiate", { ...start, method: "checkout" });
  assert.equal(session.data.amountPaise, state.order.totalPaise);
  assert.equal((await verify()).data.paymentStatus, "CAPTURED");
  assert.equal(state.consumes, 1);
});

test("negative shipping remains invalid", async () => {
  state.order.shippingFeePaise = -1;
  state.order.subtotalPaise = state.order.totalPaise + 1;
  await call("initiate", { ...start, method: "checkout" }, 409);
  assert.equal(state.creates, 0);
});


test("shared checkout is payment-only, reuses one order and verifies one allocation", async () => {
  // A tax-exclusive merchandise subtotal plus 5% GST and delivery.
  state.order.subtotalPaise = 9524;
  state.order.taxPaise = 476;
  assert.equal(state.order.subtotalPaise + state.order.taxPaise + state.order.shippingFeePaise,12345);
  const started = await call("initiate", {...start, method:"checkout"});
  const sent = await call("share", lookup);
  const share = sent.data.token;
  assert.match(share, /^sp1\./);
  assert.equal(sent.data.expiresAt, started.data.expiresAt);
  assert.equal((await call("share", lookup)).data.token, share);
  await call("share", lookup, 403, share);
  await call("status", lookup, 403, share);
  await call("initiate", {...start, method:"checkout"}, 403, share);
  await call("shared/status", {token:share.slice(0,-1) + (share.endsWith("A") ? "B" : "A")}, 403);
  const {data:view} = await call("shared/status", {token:share});
  assert.equal(view.status, "ready");
  assert.deepEqual(Object.keys(view).sort(), ["allowedMethods","amountPaise","currency","gatewayOrderId","keyId","remainingMs","status"].sort());
  assert.equal(view.amountPaise, started.data.amountPaise);
  assert.equal(view.gatewayOrderId, started.data.gatewayOrderId);
  assert.deepEqual(view.allowedMethods, ["upi","card","netbanking"]);
  assert.equal(state.creates,1);
  const {orderId: _order, ...signed} = callback();
  await call("shared/verify", {token:share,...signed,razorpayOrderId:"order_other"},403);
  assert.equal((await call("shared/verify", {token:share,...signed})).data.status,"confirmed");
  assert.equal((await call("shared/status", {token:share})).data.status,"confirmed");
  assert.equal((await call("status",lookup)).data.paymentStatus,"CAPTURED");
  assert.equal(state.creates,1);
  assert.equal(state.consumes,1);
  await call("share",lookup,409);
});

test("shared checkout cannot extend reservation or broaden configured methods", async () => {
  await call("initiate", {...start,method:"checkout"});
  const share = (await call("share",lookup)).data.token;
  const original = process.env.RAZORPAY_CHECKOUT_METHODS;
  try {
    process.env.RAZORPAY_CHECKOUT_METHODS = "upi";
    assert.equal((await call("shared/status",{token:share})).data.status,"unavailable");
  } finally { process.env.RAZORPAY_CHECKOUT_METHODS = original; }
  hold().expiresAt = new Date(Date.now() - 1);
  await call("shared/status",{token:share},403);
  await call("share",lookup,409);
  assert.equal(state.creates,1);
});
