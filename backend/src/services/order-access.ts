import { createHmac, timingSafeEqual } from "node:crypto";
import { signingKey } from "./payment-access.js";

const lifetime = 180 * 86400000;

// Domain separation prevents a receipt from authorizing payment or vice versa.
function sign(number: string, expires: number) {
  const key = signingKey();
  return key && createHmac("sha256", key)
    .update(JSON.stringify(["guest-history-v1", number, expires])).digest("base64url");
}

export function issueHistory(number: string, allocated: Date) {
  const expires = allocated.getTime() + lifetime;
  const mac = sign(number, expires);
  return mac && expires > Date.now() ? `h1.${expires}.${mac}` : null;
}

export function historyExpiry(number: string, auth: string) {
  const match = /^Bearer h1\.(\d{13})\.([\w-]{43})$/.exec(auth);
  if (!match) return null;
  const expires = Number(match[1]);
  const mac = sign(number, expires);
  return mac && timingSafeEqual(Buffer.from(mac), Buffer.from(match[2])) ? expires : null;
}
