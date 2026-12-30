import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { once } from "node:events";
import test, { mock } from "node:test";
import express from "express";
import { indexOffices } from "../../services/postal-directory.js";
import { customerFee, feePaise } from "../../services/shipping-policy.js";
test("free freight uses strict paise boundary and configured service", () => {
  for (const value of [99900,100000,100001,100100]) {
    assert.equal(customerFee(value,"standard",3100),value > 100000 ? 0 : 3100);
    assert.equal(customerFee(value,"express",4900),4900);
    assert.equal(customerFee(value,"standard",3100,[]),3100);
  }
});

const rule = { eligibility: "packedUnitsActualWeightOnly", maxGrams: 7000, additionalKg: "ceil" } as const;
const policy = {
  verifiedTable: "contract-reference-v1", version: "integration-test-v1", ttlSeconds: 60,
  gst: "finalPricesNoAddedTax",
  destinations: { "123456": { zone: "local", standard: rule, express: rule } },
};

test("contract slabs on both sides of every boundary across four zones", () => {
  const expected = {
    standard: [[27,31,36,45,57,69,81,96], [31,44,58,80,100,120,140,160],
      [34,51,70,100,125,150,175,200], [35,57,80,115,145,175,205,235]],
    express: [[28,31,36,45,57,69,81,96], [36,49,64,89,111,133,156,181],
      [40,65,110,140,190,235,275,335], [47,71,150,190,250,305,350,415]],
  };
  for (const service of ["standard", "express"] as const) {
    (["local","withinState","zoneMetro","otherStates"] as const).forEach((zone, column) => {
      let start = 1;
      [500,1000,1500,2000,3000,4000,5000,6000].forEach((end, index) => {
        for (const g of [start, end])
          assert.equal(feePaise(service, zone, g, rule), expected[service][column][index] * 100);
        start = end + 1;
      });
    });
  }
  assert.equal(feePaise("express", "local", 6001, rule), 11100);
  assert.equal(feePaise("standard", "local", 7001, rule), null);
  assert.equal(feePaise("standard", "local", 5001, {...rule, additionalKg: undefined}), null);
  assert.equal(feePaise("standard", "local", 5001, {...rule, additionalKg: "exactOnly"}), null);
});

test("guest quote, review and atomic reservation with isolated Prisma", async t => {
  const localFixture = {
    NODE_ENV: "development", MNS_LOCAL_ONLY: "true", RAZORPAY_KEY_ID: "rzp_test_GstFixture",
    RAZORPAY_KEY_SECRET: "fixture-not-a-real-key",
    DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:5435/mns_integration",
  };
  const savedEnv = Object.fromEntries(Object.keys(localFixture).map(key => [key, process.env[key]]));
  Object.assign(process.env, localFixture);
  t.after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const variant = { unitShippingWeightGrams: null as number | null, stockQuantity: 3,
    unitWidthMm: 10, product: { name: "Test", catalogueVersion: 0, categoryId: "oils" }, sku: "TEST", packLabel: "Test", pricePaise: 123 };
  const quotes = new Map<string, any>();
  let state = { order: null as any, holds: [] as any[], movements: 0 };
  let conflict = false, published = true;
  const db = {
    $queryRaw: async () => [{ now: new Date() }],
    async $transaction(fn: (client: unknown) => Promise<unknown>) {
      const before = structuredClone(state);
      try { return await fn(db); }
      catch (e) { state = before; throw e; }
    },
    shippingPincode: { findUnique: ({where}: any) => ({...where, city: "Test Town", state: "Test State", isServiceable: true}) },
    shippingQuote: {
      create: ({data}: any) => quotes.set(data.id, {...data, unavailableReason: null}),
      findUnique: ({where}: any) => {
        const q = quotes.get(where.id);
        return q && {...q, order: state.order?.shippingQuoteId === q.id ? state.order : null};
      },
    },
    productVariant: {
      findMany: ({where}: any) => where.product.isActive && !published ? [] : [{ ...variant, id: where.id.in[0] }],
      updateMany: ({where}: any) => {
        assert.equal(where.stockQuantity.gte, 2);
        return { count: conflict ? 0 : 1 };
      },
    },
    order: {
      create: ({data}: any) => {
        assert.equal(state.order, null);
        assert.equal(data.shippingAddress1, "Garden cottage, Test road");
        assert.equal(data.shippingAddress2, "Test Village");
        return state.order = { ...data, id: "order", items: data.items.create };
      },
      findUnique: ({where}: any) => state.order &&
        (where.id === state.order.id || where.checkoutIdempotencyKey === state.order.checkoutIdempotencyKey)
        ? {...state.order, stockReservations: state.holds} : null,
    },
    stockReservation: {
      findMany: () => state.holds,
      create: ({data}: any) => { state.holds.push(data); return data; },
    },
    stockMovement: { create: () => state.movements++ },
  };
  mock.module(new URL("../../config/prisma.ts", import.meta.url), { namedExports: { prisma: db } });
  const app = express();
  app.use(express.json());
  app.use("/shipping", (await import("../shipping.routes.js")).default);
  app.use("/checkout", (await import("../checkout.routes.js")).default);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  async function post(path: string, data: unknown, status = 200, key = "key") {
    const res = await fetch("http://127.0.0.1:" + (address as {port:number}).port + path, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify(data),
    });
    const body = await res.json() as any;
    assert.equal(res.status, status, JSON.stringify(body));
    return body;
  }
  const cart = { pincode: "123456", items: [{productVariantId: "a", quantity: 2}] };
  delete process.env.SHIPPING_POLICY_JSON;
  const quote = async () => (await post("/shipping/quote", cart)).data;
  assert.equal((await quote()).options[0].available, false);
  process.env.SHIPPING_POLICY_JSON = JSON.stringify(policy);
  const unavailable = (await quote()).options[1];
  assert.equal(unavailable.shippingFeePaise, null);
  assert.equal(unavailable.quoteId, null);
  assert.ok(unavailable.unavailableReason);
  assert.equal(quotes.size, 0);
  variant.unitShippingWeightGrams = 300;
  const result = await quote();
  assert.equal(result.destination, cart.pincode);
  const [standard, expressOption] = result.options;
  assert.equal(standard.serviceName, "India Post Parcel");
  assert.equal(expressOption.serviceName, "Speed Post Parcel");
  assert.notEqual(standard.quoteId, expressOption.quoteId);
  assert.equal(standard.shippingFeePaise, 3100);
  assert.equal(expressOption.shippingFeePaise, 3100);
  assert.ok(Date.parse(standard.expiresAt) > Date.parse(result.serverTime));
  const input = { ...cart, customerName: "Test User", customerMobile: "9000000000",
    house: "Garden cottage", street: "Test road", locality: "Test Village",
    city: result.city, state: result.state, shippingQuoteId: standard.quoteId, shippingServiceId: "standard" };
  for (const change of [{customerName:"12"},{house:" "}, {street:" "}, {locality:" "}, {street:input.city},
    {city:" "}, {state:" "}, {customerMobile:"5123456789"}, {pincode:"12345"}]) {
    await post("/checkout/review", {...input, ...change}, 400);
    await post("/checkout", {...input, ...change}, 400);
  }
  await post("/checkout/review", {...input, city:"Other Town"}, 409);
  await post("/checkout/review", {...input, state:"Other State"}, 409);
  const fast = await post("/checkout/review", {
    ...input, shippingServiceId: "express", shippingQuoteId: expressOption.quoteId,
  });
  assert.equal(fast.data.shippingFeePaise, expressOption.shippingFeePaise);
  assert.equal(fast.data.items[0].quantity, 2);
  variant.pricePaise = 50001;
  const free = (await quote()).options[0];
  assert.equal(free.shippingFeePaise,0);
  const freeReview = await post("/checkout/review",{...input,shippingQuoteId:free.quoteId});
  assert.equal(freeReview.data.taxPaise,5000);
  assert.equal(freeReview.data.totalPaise,105002);
  variant.pricePaise = 123;
  assert.equal(state.order, null);
  await post("/checkout", {...input, shippingFeePaise: 1}, 400);
  for (const change of [{shippingServiceId:"express"}, {shippingQuoteId:"fake"},
    {items:[{productVariantId:"b",quantity:2}]}, {items:[{productVariantId:"a",quantity:1}]}]) {
    assert.equal((await post("/checkout", {...input,...change},409)).code, "QUOTE");
  }
  process.env.SHIPPING_POLICY_JSON = JSON.stringify({...policy, destinations: {
    ...policy.destinations, "123457": policy.destinations["123456"],
  }});
  assert.equal((await post("/checkout",{...input,pincode:"123457"},409)).code,"QUOTE");
  published = false;
  assert.equal((await post("/checkout",input,409)).code,"QUOTE");
  published = true;
  variant.unitWidthMm++;
  assert.equal((await post("/checkout",input,409)).code,"QUOTE");
  variant.unitWidthMm--;
  variant.product.catalogueVersion++;
  assert.equal((await post("/checkout",input,409)).code,"QUOTE");
  variant.product.catalogueVersion--;
  variant.unitShippingWeightGrams = 301;
  assert.equal((await post("/checkout",input,409)).code,"QUOTE");
  variant.unitShippingWeightGrams = 300;
  const saved = quotes.get(standard.quoteId);
  for (const change of [{expiresAt:new Date(0)}, {shippingFeePaise:1}, {isAvailable:false},
    {tariffVersion:"old"}, {destinationPincode:"999999"}, {actualWeightGrams:599}]) {
    quotes.set(saved.id, {...saved,...change});
    assert.equal((await post("/checkout",input,409)).code,"QUOTE");
  }
  quotes.set(saved.id,saved);
  variant.pricePaise++;
  assert.equal((await post("/checkout",input,409)).code,"PRICE");
  variant.pricePaise--;
  const review = (await post("/checkout/review",input)).data;
  assert.equal(review.totalPaise,3358);
  assert.equal(review.taxPaise,12);
  assert.equal(review.productGstRateBps,500);
  variant.product.categoryId = "unverified";
  await post("/checkout/review",input,409);
  variant.product.categoryId = "oils";
  await post("/checkout", {...input, taxPaise: 0},400);
  assert.equal(review.shippingQuoteId,saved.id);
  assert.equal(state.order,null);
  conflict = true;
  assert.equal((await post("/checkout",input,409)).code,"STOCK");
  assert.equal(state.order,null);
  conflict = false;
  process.env.GUEST_PAYMENT_SECRET = randomBytes(32).toString("hex");
  const created = (await post("/checkout",input,201)).data;
  assert.match(created.paymentToken, /^\d+\.[\w-]{43}$/);
  assert.equal((await post("/checkout",input)).data.paymentToken,created.paymentToken);
  assert.equal(created.shippingServiceId,"standard");
  assert.equal(created.status,"PENDING_PAYMENT");
  assert.equal(created.totalPaise,review.totalPaise);
  assert.equal(created.taxPaise,12);
  assert.equal(db.order.findUnique({where:{id:"order"}})?.taxPaise,12);
  published = false;
  variant.pricePaise++;
  const remaining = Date.parse(created.reservationExpiresAt) - Date.parse(created.serverTime);
  assert.ok(remaining > 295000 && remaining <= 300000);
  assert.equal((await post("/checkout",input)).data.reservationExpiresAt,created.reservationExpiresAt);
  await post("/checkout",input,409,"other");
  await post("/checkout",{...input, shippingQuoteId:expressOption.quoteId},409);
  assert.equal(state.holds.length,1);
  assert.equal(state.movements,1);
});


test("postal lookup preserves distinct offices without assigning a tariff", () => {
  const row = { pincode: 123456, officename: "First", district: "District", statename: "State" };
  const index = indexOffices([row, row, { ...row, officename: "Second" }]);
  assert.deepEqual(index.get("123456")?.map(o => o.name), ["First", "Second"]);
  assert.throws(() => indexOffices([{ ...row, pincode: "000000" }]));
});
