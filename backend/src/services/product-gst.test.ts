import assert from "node:assert/strict";
import test from "node:test";
import { integrationProductGst, oilLineGst } from "./product-gst.js";

test("GST is rounded per line in integer paise", () => {
  for (const [base, gst] of [[55000,2750],[67500,3375],[85000,4250],[45000,2250],[9,0],[10,1],[19,1],[29,1],[30,2],[246,12],[2000000000,100000000]]) {
    assert.equal(oilLineGst(base),gst);
  }
  assert.equal(oilLineGst(10) + oilLineGst(10), 2);
  for (const invalid of [0,-1,1.1,Infinity,2000000001]) assert.throws(() => oilLineGst(invalid));
});

test("synthetic GST is isolated from production and live payments", () => {
  const env = { NODE_ENV: "development", MNS_LOCAL_ONLY: "true", RAZORPAY_KEY_ID: "rzp_test_fixture",
    DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:5435/mns_integration" };
  assert.equal(integrationProductGst("integration-test-v1",env),true);
  assert.equal(integrationProductGst("other-policy",env),false);
  for (const change of [{NODE_ENV:"production"},{MNS_LOCAL_ONLY:"false"},{RAZORPAY_KEY_ID:"rzp_live_fixture"},{DATABASE_URL:"postgresql://fixture:fixture@127.0.0.1:5432/production"}])
    assert.throws(() => integrationProductGst("integration-test-v1",{...env,...change}));
});
