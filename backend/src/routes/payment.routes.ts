import { Router, json, type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env.js";
import { razorpayConfigured } from "../config/razorpay.js";
import { guestAccessConfigured, hasPaymentAccess } from "../services/payment-access.js";
import { methods } from "../services/payment-session.js";
import { issueShare, readShare } from "../services/payment-share.js";
import { createRazorpayOrder, paymentStatus, PaymentError } from "../services/payment.service.js";
import { verifyRazorpayPayment, PaymentVerificationError } from "../services/payment-verification.service.js";

const router = Router();
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const gatewayId = z.string().regex(/^order_[A-Za-z0-9]{1,120}$/);
const initiate = z.strictObject({ orderId: identifier, method: identifier, key: identifier });
const status = z.strictObject({ orderId: identifier, gatewayOrderId: gatewayId });
const verify = z.strictObject({
  orderId: identifier, razorpayOrderId: gatewayId,
  razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]{1,120}$/),
  razorpaySignature: z.string().regex(/^[a-f0-9]{64}$/i),
});

function configured() {
  return razorpayConfigured && Boolean(env.RAZORPAY_KEY_ID?.trim() && env.RAZORPAY_KEY_SECRET?.trim()) &&
    guestAccessConfigured();
}

function enabledMethods() {
  const enabled = process.env.RAZORPAY_CHECKOUT_METHODS?.split(",").map(value => value.trim());
  return methods.filter(method => enabled?.includes(method));
}

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use(rateLimit({
  windowMs: 60_000, limit: 90, standardHeaders: "draft-8", legacyHeaders: false,
  message: { success: false, code: "RATE_LIMITED" },
}));
router.use(["/initiate", "/verify", "/share", "/shared/verify"], rateLimit({
  windowMs: 60_000, limit: 15, standardHeaders: "draft-8", legacyHeaders: false,
  message: { success: false, code: "RATE_LIMITED" },
}));
router.use(json({ limit: "4kb" }));

router.get("/capabilities", (_req, res) => {
  const enabled = configured() ? enabledMethods() : [];
  res.json({ success: true, data: {
    upi: enabled.includes("upi"), card: enabled.includes("card"),
    netbanking: enabled.includes("netbanking"), wallet: false, qr: false, link: false,
    cod: false, emi: false,
  } });
});

// Share only a previously created unified order. The recipient credential is
// domain-separated from guest access and cannot create another payment.
router.post("/share", async (req, res) => {
  const input = status.safeParse(req.body);
  if (!input.success) { res.status(400).json({ success: false }); return; }
  if (!configured()) { res.status(503).json({ success: false }); return; }
  const { orderId, gatewayOrderId } = input.data;
  if (!hasPaymentAccess(orderId, req.get("authorization"))) {
    res.status(403).json({ success: false }); return;
  }
  try {
    const session = await paymentStatus(orderId, gatewayOrderId);
    if (session.method !== "checkout" || session.paymentStatus !== "PENDING" ||
        session.orderStatus !== "PENDING_PAYMENT" || session.reconciliationStatus !== "CLEAR" ||
        !session.allowedMethods?.length) throw Error("Share unavailable");
    const expires = session.expiresAt.getTime();
    const token = issueShare({ orderId, gatewayOrderId, expires });
    res.json({ success: true, data: { token, expiresAt: session.expiresAt } });
  } catch {
    res.status(409).json({ success: false });
  }
});

const sharedToken = z.string().regex(/^sp1\.[\w-]{1,512}\.[\w-]{43}$/);
const sharedStatus = z.strictObject({ token: sharedToken });
const sharedVerify = z.strictObject({
  token: sharedToken,
  razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]{1,120}$/),
  razorpayOrderId: gatewayId,
  razorpaySignature: z.string().regex(/^[a-f0-9]{64}$/i),
});

router.post(["/shared/status", "/shared/verify"], async (req, res) => {
  const fail = (http: number) => { res.status(http).json({ success: false }); };
  const callback = req.path.toLowerCase().replace(/\/$/, "") === "/shared/verify";
  const parsed = (callback ? sharedVerify : sharedStatus).safeParse(req.body);
  if (!parsed.success) return fail(400);
  if (!configured()) return fail(503);
  const scope = readShare(parsed.data.token, callback);
  if (!scope) return fail(403);
  try {
    const before = await paymentStatus(scope.orderId, scope.gatewayOrderId);
    if (before.method !== "checkout" || before.expiresAt.getTime() !== scope.expires)
      return fail(403);
    if (callback) {
      const verified = sharedVerify.safeParse(req.body);
      if (!verified.success) return fail(400);
      const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = verified.data;
      if (razorpayOrderId !== scope.gatewayOrderId) return fail(403);
      const result = await verifyRazorpayPayment({
        orderId: scope.orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature,
      });
      const after = await paymentStatus(scope.orderId, scope.gatewayOrderId);
      res.json({ success: true, data: {
        status: result.status === "ALLOCATED" && after.paymentStatus === "CAPTURED" &&
          after.reconciliationStatus === "CLEAR" ? "confirmed" : "unavailable",
      } });
      return;
    }
    if (before.paymentStatus === "CAPTURED" && before.reconciliationStatus === "CLEAR") {
      res.json({ success: true, data: { status: "confirmed" } }); return;
    }
    // No personal details, receipt, guest token or order access in this response.
    const remainingMs = Math.min(scope.expires - Date.now(), scope.expires - before.serverTime.getTime());
    if (remainingMs < 1000 || before.orderStatus !== "PENDING_PAYMENT" ||
        before.paymentStatus !== "PENDING" || before.reconciliationStatus !== "CLEAR" ||
        !before.allowedMethods?.length || before.allowedMethods.some(m => !enabledMethods().includes(m))) {
      res.json({ success: true, data: { status: "unavailable" } }); return;
    }
    res.json({ success: true, data: {
      status: "ready", amountPaise: before.amountPaise, currency: before.currency,
      gatewayOrderId: scope.gatewayOrderId, allowedMethods: before.allowedMethods,
      keyId: env.RAZORPAY_KEY_ID, remainingMs,
    } });
  } catch {
    return fail(409);
  }
});

router.post(["/initiate", "/verify", "/status"], async (req, res) => {
  const fail = (http: number, code: string) => { res.status(http).json({ success: false, code }); };
  const path = req.path.toLowerCase().replace(/\/$/, "");
  const schema = path === "/initiate" ? initiate : path === "/verify" ? verify : status;
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(400, "INVALID_REQUEST");
  const input = parsed.data;
  if (!configured()) return fail(503, "PAYMENTS_UNAVAILABLE");
  if (!hasPaymentAccess(input.orderId, req.get("authorization"))) return fail(403, "ACCESS_DENIED");
  try {
    if ("method" in input) {
      const enabled = enabledMethods();
      const method = input.method === "checkout" && enabled.length
        ? "checkout" : enabled.find(value => value === input.method);
      if (!method) return fail(409, "METHOD_UNAVAILABLE");
      const data = await createRazorpayOrder(input.orderId, method, input.key, enabled);
      res.json({ success: true, data: { ...data, keyId: env.RAZORPAY_KEY_ID } });
      return;
    }
    const gatewayId = "gatewayOrderId" in input ? input.gatewayOrderId : input.razorpayOrderId;
    if ("razorpaySignature" in input) {
      const result = await verifyRazorpayPayment(input);
      const data = await paymentStatus(input.orderId, gatewayId);
      if (result.status !== "ALLOCATED") data.reconciliationStatus = "REQUIRED";
      res.json({ success: true, data });
      return;
    }
    res.json({ success: true, data: await paymentStatus(input.orderId, gatewayId) });
  } catch (error) {
    if (error instanceof PaymentError) return fail(409, error.code);
    if (error instanceof PaymentVerificationError) {
      if (error.code === "PAYMENT_NOT_CAPTURED") return fail(409, "PAYMENT_NOT_CAPTURED");
      if (error.code.startsWith("REFUND_") || error.code === "INVALID_GATEWAY_REFUND_AMOUNT")
        return fail(503, "RECONCILIATION_REQUIRED");
      return fail(400, "VERIFICATION_REJECTED");
    }
    return fail(503, "PAYMENT_RETRY_REQUIRED");
  }
});

const safeError: ErrorRequestHandler = (error, _req, res, _next) => {
  const malformed = error?.type === "entity.parse.failed" || error?.type === "entity.too.large";
  res.status(malformed ? 400 : 503).json({ success: false, code: malformed ? "INVALID_REQUEST" : "UNAVAILABLE" });
};
router.use(safeError);
export default router;
