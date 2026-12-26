import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { Prisma } from "@prisma/client";
import { runInventoryLoop } from "./loop.js";

const item = { productVariantId: "v", quantity: 2 };
function fixture() {
  return {
    stock: 2, order: { status: "PENDING_PAYMENT", totalPaise: 100, items: [{ ...item }] },
    payment: { orderId: "o", status: "CAPTURED", currency: "INR", amountPaise: 100,
      reconciliationStatus: "NOT_REQUIRED" },
    capture: { refunds: [], id: "c", paymentId: "p", amountPaise: 100, currency: "INR",
      reconciliationStatus: "PENDING_REVIEW" },
    holds: [] as any[], movements: [] as any[], allocation: null as any,
  };
}
let state = fixture();
let now = 0, conflicts = 0;
let failMovement = false, recorded = false, locked = false;
test.beforeEach(() => {
  state = fixture();
  now = conflicts = 0;
  failMovement = recorded = locked = false;
});

const tx = {
  $queryRaw(sql: TemplateStringsArray, ...args: any[]) {
    const query = sql.join("?");
    if (query.includes("clock_timestamp")) return [{ now: new Date(now) }];
    if (query.includes("SKIP LOCKED")) {
      assert.match(query, /FOR UPDATE OF o SKIP LOCKED/);
      assert.match(query, /NOT EXISTS/);
      if (locked || state.allocation) return [];
      return state.holds.filter(r => r.status === "ACTIVE" && r.expiresAt <= args[0]).slice(0,args[1]);
    }
    assert.match(query, /FOR UPDATE/);
    return [{ id: args[0] }];
  },
  order: {
    findUnique: () => ({ ...state.order, paymentAllocation: state.allocation, stockReservations: state.holds }),
    updateMany({where, data}: any) {
      if (where.status !== state.order.status || (where.payments && !recorded)) return { count: 0 };
      Object.assign(state.order, data);
      return { count: 1 };
    },
  },
  productVariant: {
    updateMany({where, data}: any) {
      assert.equal(where.stockQuantity.gte, data.stockQuantity.decrement);
      if (state.stock < where.stockQuantity.gte) return { count: 0 };
      state.stock -= data.stockQuantity.decrement;
      return { count: 1 };
    },
    update({data}: any) { state.stock += data.stockQuantity.increment; },
  },
  stockReservation: {
    findMany: ({where}: any) => state.holds.filter(r => r.orderId === where.orderId),
    create({data}: any) {
      const row = { ...data, id: String(state.holds.length) };
      state.holds.push(row);
      return row;
    },
    updateMany({where, data}: any) {
      const row = state.holds.find(r => r.id === where.id);
      if (!row || row.status !== where.status || row.expiresAt <= where.expiresAt.gt ||
          row.expiresAt > where.expiresAt.lte) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  },
  stockMovement: {
    create({data}: any) {
      if (failMovement) throw Error("audit failure");
      state.movements.push(data);
    },
  },
  orderPaymentAllocation: {
    findUnique: () => state.allocation,
    create({data}: any) {
      assert.equal(state.allocation, null);
      return state.allocation = { ...data, id: "allocation" };
    },
  },
  paymentCapture: {
    findUnique: () => ({ ...state.capture, payment: state.payment }),
    update: ({data}: any) => Object.assign(state.capture, data),
    updateMany: ({data}: any) => Object.assign(state.capture, data),
  },
  payment: { update: ({data}: any) => Object.assign(state.payment, data) },
};

// Model serial outcomes and rollback. This cannot verify PostgreSQL lock behavior.
let tail = Promise.resolve();
const prisma = {
  webhookEvent: { findUnique: () => ({ provider: "RAZORPAY", eventType: "payment.failed",
    payload: { payment: { entity: { id: "failed" } } } }) },
  $transaction(work: (client: typeof tx) => Promise<unknown>, options: any) {
    assert.equal(options.isolationLevel, "Serializable");
    const result = tail.then(async () => {
      const before = structuredClone(state);
      try {
        const value = await work(tx);
        if (conflicts > 0) {
          conflicts--;
          throw new Prisma.PrismaClientKnownRequestError("retry", {code:"P2034",clientVersion:"test"});
        }
        return value;
      } catch (error) {
        state = before;
        throw error;
      }
    });
    tail = result.then(() => {}, () => {});
    return result;
  },
};
function replace(path: string, namedExports: Record<string, unknown>) {
  mock.module(new URL("../" + path + ".ts", import.meta.url), { namedExports });
}
replace("config/prisma", { prisma });
replace("config/razorpay", { razorpayConfigured: true,
  razorpay: { payments: { fetch: async () => ({ id: "failed", status: "failed" }) } } });
replace("services/razorpay-webhook-ownership", {
  resolveWebhookOwnership: async () => ({status:"local",paymentId:"p"}),
  webhookEntity: () => ({id:"failed"}),
});
const { processRazorpayWebhookEvent } = await import("../workers/webhook-processor.service.js");
const { allocateCapturedPaymentToOrder: allocate } = await import("../services/payment-allocation.service.js");
const { reserveOrderStock, consumeOrderReservations, releaseExpiredReservations: release } =
  await import("../services/inventory.service.js");
const reserve = (id = "o") => reserveOrderStock(id, [item]);

test("five-minute reservation, idempotent allocation and no second deduction", async () => {
  assert.equal((await reserve()).expiresAt.getTime(), 300000);
  assert.ok((await reserve()).alreadyReserved);
  await assert.rejects(consumeOrderReservations("o"), {code:"RESERVATION_NOT_AVAILABLE"});
  assert.equal((await allocate("c")).status, "ALLOCATED");
  assert.equal((await allocate("c")).status, "ALLOCATED");
  assert.ok((await consumeOrderReservations("o")).alreadyConsumed);
  assert.equal(state.order.status, "CONFIRMED");
  assert.equal(state.holds[0].status, "CONSUMED");
  assert.equal(state.stock, 0);
  assert.equal(state.movements.length, 1);
});

test("competing reservations serialize and insufficient stock cannot go negative", async () => {
  const outcomes = await Promise.allSettled([reserve(), reserve("other")]);
  assert.equal(outcomes[0].status, "fulfilled");
  assert.ok(outcomes[1].status === "rejected" && outcomes[1].reason.code === "INSUFFICIENT_STOCK");
  assert.equal(state.stock, 0);
  assert.equal(state.holds.length, 1);
});

test("failed attempt leaves the hold available for a later successful payment", async () => {
  await reserve();
  await processRazorpayWebhookEvent("failure");
  assert.equal(state.holds[0].status, "ACTIVE");
  assert.equal((await allocate("c")).status, "ALLOCATED");
});

test("expiry skips locked orders and duplicate workers restore exactly once", async () => {
  await reserve();
  now = 299999;
  assert.equal((await release()).releasedCount, 0);
  now++;
  locked = true;
  assert.equal((await release()).releasedCount, 0);
  locked = false;
  const results = await Promise.all([release(), release()]);
  assert.deepEqual(results.map(r => r.releasedCount), [1,0]);
  assert.equal(state.stock, 2);
  assert.equal(state.holds[0].status, "EXPIRED");
  assert.deepEqual(state.movements.map(m => [m.quantityChange,m.referenceId]), [[-2,"0"],[2,"0"]]);
});

test("allocation wins before deadline and later expiry cannot restore sold units", async () => {
  await reserve();
  now = 299999;
  await allocate("c");
  now++;
  assert.equal((await release()).releasedCount, 0);
  assert.equal(state.stock, 0);
});

for (const recordedFirst of [true,false]) {
  test("expiry wins with capture recorded " + (recordedFirst ? "before" : "after") + " expiry", async () => {
    await reserve();
    now = 300000;
    recorded = recordedFirst;
    await release();
    if (recorded) assert.equal(state.order.status, "PAYMENT_REVIEW");
    assert.equal((await allocate("c")).status, "MANUAL_REVIEW");
    assert.equal(state.capture.reconciliationStatus, "LATE_PAYMENT_REVIEW");
    assert.equal(state.payment.reconciliationStatus, "PENDING_REVIEW");
    assert.equal(state.payment.status, "CAPTURED");
    assert.equal(state.order.status, "PAYMENT_REVIEW");
    assert.equal(state.allocation, null);
    assert.equal(state.stock, 2);
  });
}

test("expired but unswept hold cannot be consumed", async () => {
  await reserve();
  now = 300000;
  assert.equal((await allocate("c")).status, "MANUAL_REVIEW");
  await release();
  assert.equal(state.stock, 2);
});

test("incomplete holds roll back allocation and trigger review", async () => {
  await reserve();
  state.order.items[0].quantity++;
  assert.equal((await allocate("c")).status, "MANUAL_REVIEW");
  assert.equal(state.order.status, "PAYMENT_REVIEW");
  assert.equal(state.allocation, null);
  assert.equal(state.holds[0].status, "ACTIVE");
});

test("audit failure rolls back expiry and restart retries the same hold", async () => {
  await reserve();
  now = 300000;
  failMovement = true;
  await assert.rejects(release(), /audit failure/);
  assert.equal(state.stock, 0);
  assert.equal(state.holds[0].status, "ACTIVE");
  failMovement = false;
  conflicts = 2;
  await release();
  assert.equal(state.stock, 2);
  assert.equal(state.movements.length, 2);
});

test("bounded retries and batch validation", async () => {
  await assert.rejects(release(501), {code:"INVALID_BATCH_LIMIT"});
  conflicts = 3;
  await assert.rejects(reserve(), {code:"P2034"});
  assert.equal(state.stock, 2);
  assert.equal(state.holds.length, 0);
});

test("worker backs off, drains full batches and stops after current work", async () => {
  const controller = new AbortController();
  const delays: number[] = [];
  const logs: string[] = [];
  let calls = 0;
  await runInventoryLoop(controller.signal, async limit => {
    calls++;
    if (calls <= 2) throw Error("private");
    if (calls === 3) return { releasedCount: limit };
    if (calls === 5) controller.abort();
    return { releasedCount: 0 };
  }, message => logs.push(message), async ms => { delays.push(ms); });
  assert.deepEqual(delays, [1000,2000,5000]);
  assert.equal(calls, 5);
  assert.ok(logs.every(message => !message.includes("private")));
});


test("restart after a failed batch reclaims the hold without a second release", async () => {
  await reserve();
  now = 300000;
  for (const fail of [true, false, false]) {
    const controller = new AbortController();
    failMovement = fail;
    await runInventoryLoop(controller.signal, release, () => {}, async () => controller.abort());
    assert.equal(state.stock, fail ? 0 : 2);
  }
  assert.equal(state.movements.length, 2);
});

test("allocation retry after serialization rollback consumes only once", async () => {
  await reserve();
  conflicts = 1;
  assert.equal((await allocate("c")).status, "ALLOCATED");
  assert.equal(state.stock, 0);
  assert.equal(state.holds[0].status, "CONSUMED");
  assert.equal(state.movements.length, 1);
});

test("raw SQL lock failures retry only for serialization and deadlock codes", async () => {
  const { isTransactionConflict } = await import("../services/inventory.service.js");
  for (const code of ["40001", "40P01", "23505"]) {
    const error = new Prisma.PrismaClientKnownRequestError("lock", {
      code: "P2010", clientVersion: "test", meta: { code },
    });
    assert.equal(isTransactionConflict(error), code !== "23505");
  }
});
