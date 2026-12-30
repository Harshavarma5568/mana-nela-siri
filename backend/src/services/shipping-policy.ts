import { readFileSync } from "node:fs";
import { z } from "zod";

export const origin = "Autonagar, Hyderabad 500070";
export const services = {
  standard: { service: "PARCEL_RETAIL", serviceName: "India Post Parcel" },
  express: { service: "SPEED_POST_PARCEL_RETAIL", serviceName: "Speed Post Parcel" },
} as const;
export type Service = keyof typeof services;
const zones = ["local", "withinState", "zoneMetro", "otherStates"] as const;
const limits = [500, 1000, 1500, 2000, 3000, 4000, 5000];

// Recorded reference only. Activation requires explicit verification of this exact table.
export const rates = {
  standard: [
    [2700,3100,3400,3500], [3100,4400,5100,5700], [3600,5800,7000,8000],
    [4500,8000,10000,11500], [5700,10000,12500,14500], [6900,12000,15000,17500],
    [8100,14000,17500,20500], [1500,2000,2500,3000],
  ],
  express: [
    [2800,3600,4000,4700], [3100,4900,6500,7100], [3600,6400,11000,15000],
    [4500,8900,14000,19000], [5700,11100,19000,25000], [6900,13300,23500,30500],
    [8100,15600,27500,35000], [1500,2500,6000,6500],
  ],
};

const rule = z.strictObject({
  eligibility: z.literal("packedUnitsActualWeightOnly"),
  maxGrams: z.int32().positive(),
  additionalKg: z.enum(["ceil", "exactOnly"]).optional(),
});
const policySchema = z.strictObject({
  freeServices: z.array(z.enum(["standard","express"])).optional(),
  verifiedTable: z.literal("contract-reference-v1"),
  version: z.string().trim().min(1),
  ttlSeconds: z.int32().positive(),
  gst: z.literal("finalPricesNoAddedTax"),
  destinations: z.record(z.string().regex(/^[1-9]\d{5}$/), z.strictObject({
    // Commercial imports can supply verified parcel coverage separately from tariffs.
    parcel: z.strictObject({
      city: z.string().trim().min(2).max(100),
      state: z.string().trim().min(2).max(100),
      serviceable: z.boolean(),
    }).optional(),
    zone: z.enum(zones),
    standard: rule.optional(),
    express: rule.optional(),
  })),
});
let filePolicy: z.infer<typeof policySchema> | undefined;
function allowedPolicy(policy: z.infer<typeof policySchema> | undefined) {
  // These synthetic zones are only for the loopback integration launcher.
  if (policy?.version === "integration-test-v1" &&
      (process.env.NODE_ENV !== "development" || process.env.MNS_LOCAL_ONLY !== "true")) return undefined;
  return policy;
}

export function shippingPolicy() {
  // Large approved PIN tables exceed Windows environment variable limits.
  const file = process.env.SHIPPING_POLICY_FILE;
  if (file) {
    if (process.env.SHIPPING_POLICY_JSON) throw Error("Ambiguous shipping policy");
    return allowedPolicy(filePolicy ??= policySchema.parse(JSON.parse(readFileSync(file, "utf8"))));
  }
  try {
    return allowedPolicy(policySchema.safeParse(JSON.parse(process.env.SHIPPING_POLICY_JSON ?? "null")).data);
  } catch {
    return undefined;
  }
}

export const freeAbovePaise = 100_000;
export const defaultFreeServices: Service[] = ["standard"];

export function customerFee(subtotal: number, service: Service, tariff: number, eligible: Service[] = defaultFreeServices) {
  return subtotal > freeAbovePaise && eligible.includes(service) ? 0 : tariff;
}

export function feePaise(
  service: Service, zone: typeof zones[number], grams: number, policy?: z.infer<typeof rule>,
) {
  const column = zones.indexOf(zone);
  if (!policy || column < 0 || !Number.isSafeInteger(grams) || grams <= 0 ||
      grams > policy.maxGrams) return null;
  const table = rates[service];
  const index = limits.findIndex(limit => grams <= limit);
  if (index >= 0) return table[index][column];
  const extra = grams - 5000;
  if (!policy.additionalKg || (extra % 1000 && policy.additionalKg !== "ceil")) return null;
  const fee = table[6][column] + Math.ceil(extra / 1000) * table[7][column];
  return fee <= 2_000_000_000 ? fee : null;
}
