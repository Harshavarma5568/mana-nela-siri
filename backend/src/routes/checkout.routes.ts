import { Router } from "express";
import { z } from "zod";

import {
  CheckoutError,
  createCheckout,
} from "../services/checkout.service.js";

const router = Router();

const checkoutSchema = z.object({
  customerName: z.string().trim().min(2).max(100),
  customerMobile: z.string().regex(/^[6-9][0-9]{9}$/, "Enter a valid 10-digit Indian mobile number."),
  addressLine1: z.string().trim().min(5).max(200),
  addressLine2: z.string().trim().max(200).optional(),
  landmark: z.string().trim().max(120).optional(),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, "Enter a valid six-digit Indian pincode."),
  items: z.array(
    z.object({
      productVariantId: z.string().trim().min(1).max(128),
      quantity: z.number().int().min(1).max(100),
    }).strict(),
  ).min(1).max(20),
}).strict();

function checkoutErrorStatus(code: string): number {
  switch (code) {
    case "INVALID_IDEMPOTENCY_KEY":
    case "INVALID_CART":
    case "INVALID_ITEM":
    case "INVALID_QUANTITY":
      return 400;

    case "IDEMPOTENCY_KEY_CONFLICT":
      return 409;

    case "PINCODE_NOT_SERVICEABLE":
    case "PRODUCT_UNAVAILABLE":
    case "INSUFFICIENT_STOCK":
    case "RESERVATION_CONFLICT":
    case "CHECKOUT_NOT_PENDING":
    case "ORDER_NOT_PENDING":
      return 409;

    default:
      return 400;
  }
}

router.post("/", async (req, res, next) => {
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
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        status: result.order.status,
        currency: "INR",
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
      res.status(checkoutErrorStatus(error.code)).json({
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
