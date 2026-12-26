import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),

  PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(4000),

  ADMIN_ORIGIN: z.string().optional(),
  ADMIN_IDLE_MINUTES: z.string().optional(),
  ADMIN_ABSOLUTE_MINUTES: z.string().optional(),
  CORS_ORIGIN: z.string().default(""),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  DATABASE_URL: z.string().optional()
}).superRefine((data, ctx) => {
  if (Boolean(data.RAZORPAY_KEY_ID) !== Boolean(data.RAZORPAY_KEY_SECRET)) {
    ctx.addIssue({
      code: "custom",
      path: ["RAZORPAY_KEY_SECRET"],
      message: "Razorpay key ID and key secret must be configured together."
    });
  }
  if (data.NODE_ENV === "production" && !data.DATABASE_URL) {
    ctx.addIssue({
      code: "custom",
      path: ["DATABASE_URL"],
      message: "DATABASE_URL is required in production."
    });
  }

  if (
    data.DATABASE_URL &&
    !/^postgres(ql)?:\/\//i.test(data.DATABASE_URL)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["DATABASE_URL"],
      message: "DATABASE_URL must be a PostgreSQL connection URL."
    });
  }

  if (data.CORS_ORIGIN.trim()) {
    const origins = data.CORS_ORIGIN.split(",").map(
      (origin) => origin.trim()
    );

    for (const origin of origins) {
      try {
        const url = new URL(origin);

        if (!["http:", "https:"].includes(url.protocol)) {
          throw new Error("Unsupported protocol");
        }
      } catch {
        ctx.addIssue({
          code: "custom",
          path: ["CORS_ORIGIN"],
          message: `Invalid CORS origin: ${origin}`
        });
      }
    }
  }
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  console.error(
    "Invalid environment configuration:",
    Object.keys(result.error.flatten().fieldErrors)
  );
  process.exit(1);
}

export const env = result.data;
