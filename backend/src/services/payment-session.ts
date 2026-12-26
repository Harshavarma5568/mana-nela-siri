import { createHash } from "node:crypto";

export const methods = ["upi", "card", "netbanking"] as const;
export type Method = typeof methods[number];

// Persist method and key binding in the payment primary key, which doubles
// as an opaque receipt (at most 38 characters). Never store the client key.
export function receipt(orderId: string, method: Method, key: string) {
  const digest = createHash("sha256").update(JSON.stringify([orderId, method, key]))
    .digest("hex").slice(0, 24);
  return "p1_" + method + "_" + digest;
}

export function sessionMethod(id: string) {
  return methods.find(method => id.startsWith("p1_" + method + "_"));
}
