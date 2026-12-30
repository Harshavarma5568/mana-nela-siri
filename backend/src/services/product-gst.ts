// Test-only GST policy. A production tax policy requires separate approval.
export const productGstRateBps = 500;

export function integrationProductGst(policyVersion: string, env = process.env): boolean {
  if (policyVersion !== "integration-test-v1") return false;
  let database: URL;
  try { database = new URL(env.DATABASE_URL ?? ""); }
  catch { throw Error("Isolated GST test configuration required"); }
  if (env.NODE_ENV !== "development" || env.MNS_LOCAL_ONLY !== "true" ||
      !/^rzp_test_[a-zA-Z0-9]+$/.test(env.RAZORPAY_KEY_ID ?? "") ||
      !["postgres:", "postgresql:"].includes(database.protocol) ||
      database.host !== "127.0.0.1:5435" || database.pathname !== "/mns_integration" ||
      database.hash) throw Error("Isolated GST test configuration required");
  return true;
}

// Round once per variant line to the nearest paise (half up).
export function oilLineGst(lineTotalPaise: number): number {
  if (!Number.isSafeInteger(lineTotalPaise) || lineTotalPaise <= 0 ||
      lineTotalPaise > 2_000_000_000) throw Error("Invalid GST taxable amount");
  return Math.floor((lineTotalPaise + 10) / 20);
}
