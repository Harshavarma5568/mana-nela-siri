import { paymentAccess } from "../services/payment-access.js";
import { cartSchema } from "./shipping.routes.js";
import { Router } from "express";
import { z } from "zod";

import {
  CheckoutError,
  createCheckout, reviewCheckout,
} from "../services/checkout.service.js";

const router = Router();

const place = z.string().trim().min(2).max(100).regex(/\p{L}/u);
const checkoutSchema = z.object({
  customerName: z.string().trim().min(2).max(100).regex(/^\p{L}[\p{L}\p{M} .'\u2019-]*$/u),
  customerMobile: z.string().regex(/^[6-9][0-9]{9}$/, "Enter a valid 10-digit Indian mobile number."),
  house: z.string().trim().max(98).regex(/\p{N}|\p{L}.*\p{L}/u),
  street: place,
  locality: place,
  city: place,
  state: place,
  landmark: z.string().trim().max(120).optional(),
  ...cartSchema.shape,
  shippingQuoteId: z.string().min(1).max(128),
  shippingServiceId: z.enum(["standard", "express"]),
}).strict().refine(data => data.street.toLowerCase() !== data.city.toLowerCase(), {
  path: ["street"], message: "Enter the street, road or building, beyond the town name.",
});

router.post(["/", "/review"], async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    const parsed = checkoutSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Please check your checkout details.",
        errors: parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
      return;
    }

    const { shippingQuoteId, shippingServiceId } = parsed.data;
    const selection = { shippingQuoteId, shippingServiceId, currency: "INR" };
    if (req.path.replace(/\/$/, "").toLowerCase() === "/review") {
      const review = await reviewCheckout(parsed.data);
      res.json({ success: true, data: { ...selection, ...review, serverTime: new Date() } });
      return;
    }

    const idempotencyKey = req.get("Idempotency-Key");

    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      res.status(400).json({
        success: false,
        message: "The Idempotency-Key header is required.",
      });
      return;
    }

    const result = await createCheckout(parsed.data, idempotencyKey.trim());

    res.status(result.alreadyCreated ? 200 : 201).json({
      success: true,
      message: result.alreadyCreated
        ? "Existing checkout retrieved."
        : "Checkout created and stock reserved.",
      data: {
        ...paymentAccess(result.order.id, result.reservation.expiresAt),
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        status: result.order.status,
        ...selection, serverTime: new Date(),
        subtotalPaise: result.order.subtotalPaise,
        shippingFeePaise: result.order.shippingFeePaise,
        taxPaise: result.order.taxPaise,
        totalPaise: result.order.totalPaise,
        reservationExpiresAt: result.reservation.expiresAt,
        items: result.order.items.map((item) => ({
          productVariantId: item.productVariantId,
          productName: item.productName,
          variantLabel: item.variantLabel,
          sku: item.sku,
          unitPricePaise: item.unitPricePaise,
          quantity: item.quantity,
          lineTotalPaise: item.lineTotalPaise,
        })),
      },
    });
  } catch (error) {
    if (error instanceof CheckoutError) {
      res.status(error.code === "INVALID_IDEMPOTENCY_KEY" ? 400 : 409).json({
        success: false,
        code: error.code,
        message: error.message,
      });
      return;
    }

    next(error);
  }
});

export default router;
