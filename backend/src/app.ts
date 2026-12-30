import { publicSettings } from "./owner/settings.js";
import { adminRouter } from "./owner/routes.js";
import paymentRouter from "./routes/payment.routes.js";
import express from "express";
import { guestOrders } from "./owner/orders.js";
import cors from "cors";
import {directory} from "./owner/imageStorage.js";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";

import { env } from "./config/env.js";
import healthRouter from "./routes/health.routes.js";
import productRouter from "./routes/product.routes.js";
import shippingRouter from "./routes/shipping.routes.js";
import checkoutRouter from "./routes/checkout.routes.js";
import razorpayWebhookRouter from "./routes/razorpay-webhook.routes.js";
import { errorHandler } from "./middleware/error-handler.js";

const app = express();

app.disable("x-powered-by");
app.use(helmet());
if(env.NODE_ENV!=="production") app.use("/product-uploads",express.static(directory,{
  index:false,setHeaders(res){res.setHeader("Cross-Origin-Resource-Policy","cross-origin")}
}));
app.use("/api/admin", adminRouter());

const allowedOrigins = env.CORS_ORIGIN
  ?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins?.length ? allowedOrigins : false
  })
);

const razorpayWebhookRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

app.use("/api/webhooks/razorpay", razorpayWebhookRateLimit, express.raw({ type: "application/json", limit: "1mb" }), razorpayWebhookRouter);

app.use("/api/orders", guestOrders);
app.use("/api/payments", paymentRouter);

app.use(express.json({ limit: "100kb" }));

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false
  })
);

app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "MANA NELA SIRI API is ready."
  });
});

app.use("/api/settings", publicSettings);
app.use("/api/health", healthRouter);
app.use("/api/products", productRouter);
app.use("/api/shipping", shippingRouter);
app.use("/api/checkout", checkoutRouter);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found."
  });
});

app.use(errorHandler);

export default app;
