// node --experimental-test-module-mocks --import tsx --test src/workers/__tests__/webhook-ownership.test.ts
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";

const calls: string[] = [];
let verifiedBody = "";
let mapped = false;
let captured = false;
let unavailable = false;
let transactionOwner = "local";
let includeRefund = false;
let stored: any;
const payment = { id: "pay_test", order_id: "order_test", amount: 100,
  currency: "INR", status: "captured", captured: true, created_at: 1 };
const refund = { id: "rfnd_test", payment_id: payment.id, amount: 100,
  currency: "INR", status: "processed", created_at: 2 };
const transaction = {
  paymentCapture: { findUnique: async () => ({
    id: "c", paymentId: transactionOwner, payment: { orderId: "order" },
    currency: "INR", amountPaise: 100,
  }) },
  $queryRaw: async () => [{ id: "order" }],
  refund: {
    findUnique: async () => null,
    findMany: async () => [],
    upsert: async ({ create }: { create: object }) => {
      calls.push("refund");
      return { id: "refund", ...create };
    },
  },
};
const prisma = {
  $transaction: async (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
  paymentCapture: { findUnique: async () => {
    calls.push("lookup");
    if (unavailable) throw new Error("private database error");
    return captured ? { paymentId: "local", payment: { gatewayOrderId: payment.order_id } } : null;
  } },
  payment: { findUnique: async () => mapped ? {
    id: "local", gatewayOrderId: payment.order_id, amountPaise: 100, currency: "INR",
  } : null },
  webhookEvent: {
    create: async ({ data }: { data: object }) => {
      if (stored) throw new Prisma.PrismaClientKnownRequestError("duplicate", {
        code: "P2002", clientVersion: "test",
      });
      return stored = { ...data, id: "event" };
    },
    findUnique: async () => stored,
  },
};
function replace(path: string, namedExports: Record<string, unknown>) {
  mock.module(new URL("../../" + path + ".ts", import.meta.url), { namedExports });
}
replace("config/prisma", { prisma });
replace("config/env", { env: { RAZORPAY_WEBHOOK_SECRET: "mock" } });
mock.module("razorpay", { defaultExport: {
  validateWebhookSignature: (body: string, signature: string) => {
    verifiedBody = body;
    return signature === "valid";
  },
} });
replace("config/razorpay", { razorpayConfigured: true, razorpay: {
  payments: {
    fetch: async () => { calls.push("fetch"); return payment; },
    fetchMultipleRefund: async () => { calls.push("refunds"); return { items: includeRefund ? [refund] : [] }; },
  },
  refunds: { fetch: async () => { calls.push("fetchRefund"); return refund; } },
} });
replace("services/payment-capture.service", {
  recordVerifiedPaymentCapture: async () => { calls.push("capture"); return { captureId: "c" }; },
});
replace("services/payment-allocation.service", {
  allocateCapturedPaymentToOrder: async () => calls.push("allocate"),
});
const { receiveRazorpayWebhook } = await import("../../services/razorpay-webhook.service.js");
const { processRazorpayWebhookEvent } = await import("../webhook-processor.service.js");
function receive(event = "payment.captured", signature = "valid") {
  const payload = event.startsWith("refund") ? { refund: { entity: refund } } : { payment: { entity: payment } };
  return receiveRazorpayWebhook(Buffer.from(JSON.stringify({ event, payload })), signature, "delivery");
}
const run = () => processRazorpayWebhookEvent("event");
test.beforeEach(() => {
  verifiedBody = "";
  transactionOwner = "local";
  includeRefund = false;
  mapped = captured = unavailable = false;
  stored = undefined;
  calls.length = 0;
});
for (const event of ["payment.captured", "payment.failed", "refund.created", "refund.processed", "refund.failed"]) {
  test(`${event} verifies original bytes and persists only lookup identifiers`, async () => {
    const isRefund = event.startsWith("refund.");
    const kind = isRefund ? "refund" : "payment";
    const details = { email: "private@example.test", contact: "+123456789", notes: { secret: "private" } };
    const entity = { ...(isRefund ? refund : payment), ...details };
    const raw = JSON.stringify({ event, ...details, payload: {
      [kind]: { entity, ...details }, customer: { entity: details },
    } }, null, 2);
    await receiveRazorpayWebhook(Buffer.from(raw), "valid", "delivery");
    assert.equal(verifiedBody, raw);
    const identifiers = isRefund ? { id: refund.id, payment_id: payment.id }
      : { id: payment.id, order_id: payment.order_id };
    assert.deepEqual(stored.payload, { payload: { [kind]: { entity: identifiers } } });
    assert.equal(JSON.stringify(stored).includes("private"), false);
    await assert.rejects(run(), { code: "OWNERSHIP_UNRESOLVED" });
    mapped = captured = true;
    assert.equal((await run()).outcome, "PROCESSED");
    assert.ok(calls.includes(isRefund ? "refund" : "allocate"));
  });
}
test("unsupported events retain only delivery metadata", async () => {
  await receive("order.paid");
  assert.deepEqual(stored.payload, {});
  assert.equal((await run()).outcome, "IGNORED");
  assert.deepEqual(calls, []);
});
test("invalid identifiers never reach lookup or persistence", async () => {
  for (const value of [12, {}, ["pay_test"], "", "pay_", "pay_x@example.test", "pay_" + "a".repeat(252)]) {
    const body = { event: "payment.captured", payload: { payment: { entity: { ...payment, id: value } } } };
    await assert.rejects(receiveRazorpayWebhook(Buffer.from(JSON.stringify(body)), "valid", "delivery"), /identifier/);
  }
  for (const entity of [{ ...refund, payment_id: 42 }, { ...refund, id: "pay_wrong" }]) {
    const body = { event: "refund.created", payload: { refund: { entity } } };
    await assert.rejects(receiveRazorpayWebhook(Buffer.from(JSON.stringify(body)), "valid", "delivery"), /identifier/);
  }
  await assert.rejects(receiveRazorpayWebhook(Buffer.from("{}"), "valid", "x".repeat(256)), /event ID/);
  assert.equal(stored, undefined);
  assert.deepEqual(calls, []);
});
test("legacy full envelopes remain processable", async () => {
  mapped = captured = true;
  for (const [eventType, payload] of [
    ["payment.captured", { payment: { entity: payment } }],
    ["refund.processed", { refund: { entity: refund } }],
  ]) {
    stored = { provider: "RAZORPAY", eventType, payload: { event: eventType, payload } };
    assert.equal((await run()).outcome, "PROCESSED");
  }
  assert.ok(calls.includes("allocate") && calls.includes("refund"));
});
test("invalid signature precedes lookup and storage", async () => {
  await assert.rejects(receive(undefined, "invalid"), /signature verification failed/);
  assert.deepEqual(calls, []);
  assert.equal(stored, undefined);
});
test("unrelated payment remains unresolved without gateway calls or mutations", async () => {
  assert.equal((await receive()).processingStatus, "RECEIVED");
  await assert.rejects(run(), { code: "OWNERSHIP_UNRESOLVED" });
  assert.deepEqual(calls, ["lookup", "lookup"]);
});
test("worker rechecks a previously mapped payment", async () => {
  mapped = true;
  await receive();
  mapped = false;
  await assert.rejects(run(), { code: "OWNERSHIP_UNRESOLVED" });
  assert.deepEqual(calls, ["lookup", "lookup"]);
});
test("duplicate leaves terminal failure intact", async () => {
  await receive();
  stored.processingStatus = "FAILED";
  stored.processingAttempts = 10;
  const result = await receive();
  assert.equal(result.duplicate, true);
  assert.equal(result.processingStatus, "FAILED");
  assert.equal(stored.processingAttempts, 10);
});
test("lookup failure retries safely and valid capture reconciles before allocation", async () => {
  unavailable = true;
  await receive();
  await assert.rejects(run(), { code: "OWNERSHIP_LOOKUP_FAILED", message: "Webhook ownership lookup failed." });
  assert.deepEqual(calls, ["lookup", "lookup"]);
  unavailable = false;
  mapped = true;
  assert.equal((await run()).outcome, "PROCESSED");
  assert.deepEqual(calls.slice(2), ["lookup", "fetch", "fetch", "capture", "refunds", "allocate"]);
});
test("refund waits for local capture before verification and recording", async () => {
  await receive("refund.processed");
  await assert.rejects(run(), { code: "OWNERSHIP_UNRESOLVED" });
  assert.deepEqual(calls, ["lookup", "lookup"]);
  captured = true;
  await run();
  assert.deepEqual(calls.slice(2), ["lookup", "fetchRefund", "refund"]);
});
test("direct refund rejects ownership mismatch inside the transaction", async () => {
  captured = true;
  transactionOwner = "other";
  await receive("refund.processed");
  await assert.rejects(run(), { code: "REFUND_PAYMENT_OWNERSHIP_MISMATCH" });
  assert.deepEqual(calls, ["lookup", "lookup", "fetchRefund"]);
});
test("capture reconciliation rejects mismatched refund before refund write or allocation", async () => {
  mapped = includeRefund = true;
  transactionOwner = "other";
  await receive();
  await assert.rejects(run(), { code: "REFUND_PAYMENT_OWNERSHIP_MISMATCH" });
  assert.deepEqual(calls, ["lookup", "lookup", "fetch", "fetch", "capture", "refunds"]);
});
