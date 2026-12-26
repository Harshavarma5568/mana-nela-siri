import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { argon2id, hash, verify } from "argon2";
import { z } from "zod";

export const email = z.string().trim().max(254).email().toLowerCase();
export const newPassword = z.string().max(256).refine(value =>
  Array.from(value).length >= 15 && value.trim().length > 0 && !value.includes("\0"));

export function hashPassword(password: string) {
  return hash(newPassword.parse(password), {
    type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1, hashLength: 32,
  });
}

let fallback: Promise<string> | undefined;
export async function matchesPassword(stored: string | undefined, supplied: string) {
  // Run the same password verifier on misses. The dummy secret is never an account.
  const dummy = await (fallback ??= hashPassword(randomBytes(32).toString("hex")));
  const usable = stored?.startsWith("$argon2id$");
  const valid = await verify(usable ? stored! : dummy, supplied);
  return Boolean(usable && valid);
}

export function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function csrf(token: string) {
  return createHmac("sha256", token).update("owner-csrf-v1").digest("base64url");
}

export function validCsrf(token: string, value?: string) {
  return !!value && /^[\w-]{43}$/.test(value) &&
    timingSafeEqual(Buffer.from(csrf(token)), Buffer.from(value));
}

type Settings = {
  ADMIN_ORIGIN?: string;
  ADMIN_IDLE_MINUTES?: string;
  ADMIN_ABSOLUTE_MINUTES?: string;
  NODE_ENV: string;
};

export function ownerPolicy(settings: Settings) {
  const origin = settings.ADMIN_ORIGIN;
  const idle = Number(settings.ADMIN_IDLE_MINUTES ?? 30);
  const absolute = Number(settings.ADMIN_ABSOLUTE_MINUTES ?? 480);
  if (!origin || !Number.isSafeInteger(idle) || !Number.isSafeInteger(absolute) ||
      idle < 1 || absolute < idle || absolute > 10080) return null;
  try {
    const url = new URL(origin);
    const secure = url.protocol === "https:";
    if (url.origin !== origin || (!secure && (settings.NODE_ENV === "production" ||
        url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) return null;
    return { origin, secure, idle: idle * 60000, absolute: absolute * 60000,
      cookie: secure ? "__Host-mns-owner" : "mns-owner-dev" };
  } catch {
    return null;
  }
}
export type Policy = NonNullable<ReturnType<typeof ownerPolicy>>;
