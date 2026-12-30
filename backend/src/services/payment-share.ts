import { createHmac, timingSafeEqual } from "node:crypto";
import { signingKey } from "./payment-access.js";

const orderPattern = /^[A-Za-z0-9_-]{1,128}$/;
const gatewayPattern = /^order_[A-Za-z0-9]{1,120}$/;
const grace = 24 * 60 * 60 * 1000;
type Scope = { orderId: string; gatewayOrderId: string; expires: number };

function mac(payload: string) {
  const key = signingKey();
  return key && createHmac("sha256", key)
    .update("mns-payment-share-v1:" + payload).digest("base64url");
}

export function issueShare(scope: Scope, now = Date.now()) {
  if (!orderPattern.test(scope.orderId) || !gatewayPattern.test(scope.gatewayOrderId) ||
      !Number.isSafeInteger(scope.expires) || scope.expires <= now ||
      scope.expires - now > 300000) throw Error("Invalid share scope");
  const payload = Buffer.from(JSON.stringify([scope.orderId, scope.gatewayOrderId, scope.expires])).toString("base64url");
  const signature = mac(payload);
  if (!signature) throw Error("Share unavailable");
  return "sp1." + payload + "." + signature;
}

// The grace window is only for recording signed callbacks from an already
// opened checkout. It must never authorize another checkout or guest access.
export function readShare(token: string, callbackOnly = false, now = Date.now()): Scope | null {
  const parts = /^sp1\.([\w-]{1,512})\.([\w-]{43})$/.exec(token);
  if (!parts) return null;
  const expected = mac(parts[1]);
  if (!expected || !timingSafeEqual(Buffer.from(expected), Buffer.from(parts[2]))) return null;
  try {
    const data: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!Array.isArray(data) || data.length !== 3) return null;
    const [orderId, gatewayOrderId, expires] = data;
    if (typeof orderId !== "string" || !orderPattern.test(orderId) ||
        typeof gatewayOrderId !== "string" || !gatewayPattern.test(gatewayOrderId) ||
        !Number.isSafeInteger(expires) || expires > now + 300000 ||
        expires + (callbackOnly ? grace : 0) <= now) return null;
    return { orderId, gatewayOrderId, expires };
  } catch { return null; }
}
