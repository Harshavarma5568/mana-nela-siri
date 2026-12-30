import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { issueShare, readShare } from "./payment-share.js";
import { hasPaymentAccess } from "./payment-access.js";

test("share token is bound, expires, and cannot grant guest access", () => {
  process.env.GUEST_PAYMENT_SECRET = randomBytes(32).toString("hex");
  const now = Date.now();
  const scope = { orderId: "o", gatewayOrderId: "order_1", expires: now + 300000 };
  const token = issueShare(scope, now);
  assert.deepEqual(readShare(token, false, now), scope);
  assert.equal(hasPaymentAccess("o", "Bearer " + token), false);
  assert.equal(readShare(token, false, scope.expires), null);
  assert.deepEqual(readShare(token, true, scope.expires), scope);
  assert.equal(readShare(token, true, scope.expires + 86400000), null);
  const segments = token.split(".");
  segments[2] = (segments[2][0] === "A" ? "B" : "A") + segments[2].slice(1);
  assert.equal(readShare(segments.join("."), false, now), null);
  assert.throws(() => issueShare({ ...scope, expires: now + 300001 }, now));
});
