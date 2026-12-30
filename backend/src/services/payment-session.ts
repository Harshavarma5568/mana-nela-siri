import { createHash } from "node:crypto";

export const methods = ["upi", "card", "netbanking"] as const;
export type Method = typeof methods[number];
export type SessionMode = Method | "checkout";

// Persist method and key binding in the payment primary key, which doubles
// as an opaque receipt (at most 38 characters). Never store the client key.
export function receipt(orderId: string, method: SessionMode, key: string, allowed: readonly Method[] = []) {
  if (method === "checkout") {
    // Bind the exact server-approved instruments to the immutable receipt.
    // A later configuration change cannot broaden an in-flight payment.
    const mask = methods.reduce((sum, value, index) => sum + (allowed.includes(value) ? 2 ** index : 0), 0);
    if (!mask || allowed.length !== new Set(allowed).size || allowed.some(value => !methods.includes(value)))
      throw new Error("Invalid checkout scope");
    const digest = createHash("sha256").update(JSON.stringify([orderId, method, mask, key]))
      .digest("hex").slice(0, 24);
    return "p2_" + mask + "_" + digest;
  }
  const digest = createHash("sha256").update(JSON.stringify([orderId, method, key]))
    .digest("hex").slice(0, 24);
  return "p1_" + method + "_" + digest;
}

function checkoutMask(id: string): number {
  return Number(/^p2_([1-7])_[a-f0-9]{24}$/.exec(id)?.[1] ?? 0);
}

export function sessionMethod(id: string): SessionMode | undefined {
  if (checkoutMask(id)) return "checkout";
  return methods.find(method => id.startsWith("p1_" + method + "_"));
}

export function sessionMethods(id: string): Method[] | undefined {
  // Malformed new-format receipts fail closed; old unscoped records
  // retain their existing reconciliation behavior.
  if (id.startsWith("p2_")) {
    const mask = checkoutMask(id);
    return methods.filter((_method, index) => (mask & (2 ** index)) !== 0);
  }
  const legacy = methods.find(method => id.startsWith("p1_" + method + "_"));
  return legacy ? [legacy] : undefined;
}
