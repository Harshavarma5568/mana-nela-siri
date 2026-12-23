import Razorpay from "razorpay";
import { env } from "./env.js";

export const razorpayConfigured = Boolean(
  env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET
);

export const razorpay = razorpayConfigured
  ? new Razorpay({
      key_id: env.RAZORPAY_KEY_ID!,
      key_secret: env.RAZORPAY_KEY_SECRET!
    })
  : null;