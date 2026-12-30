import { createHmac, timingSafeEqual } from "node:crypto";

export function signingKey() {
  const key = process.env.GUEST_PAYMENT_SECRET;
  return key && /^[a-f0-9]{64}$/i.test(key) ? Buffer.from(key, "hex") : null;
}

export function guestAccessConfigured() {
  return Boolean(signingKey());
}

function sign(orderId: string, expires: number) {
  const key = signingKey();
  return key && createHmac("sha256", key)
    .update(JSON.stringify(["guest-payment-v1", orderId, expires])).digest("base64url");
}

// Retries reproduce the credential without storing bearer tokens or extending access.
export function paymentAccess(orderId: string, reservationEnd: Date) {
  const expires = reservationEnd.getTime() + 24 * 60 * 60 * 1000;
  const mac = sign(orderId, expires);
  return mac ? { paymentToken: expires + "." + mac, paymentTokenExpiresAt: new Date(expires) } : {};
}

export function hasPaymentAccess(orderId: string, authorization?: string) {
  const match = /^Bearer (\d{13})\.([\w-]{43})$/.exec(authorization ?? "");
  if (!match || Number(match[1]) <= Date.now()) return false;
  const mac = sign(orderId, Number(match[1]));
  return !!mac && timingSafeEqual(Buffer.from(mac), Buffer.from(match[2]));
}
