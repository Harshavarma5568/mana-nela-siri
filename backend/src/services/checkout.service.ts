import { randomBytes } from "node:crypto";
import { OrderStatus, Prisma } from "@prisma/client";

import { prisma } from "../config/prisma.js";
import {
  InventoryError,
  reserveOrderStock,
} from "./inventory.service.js";

export class CheckoutError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "CheckoutError";
  }
}

export interface CheckoutInput {
  customerName: string;
  customerMobile: string;
  addressLine1: string;
  addressLine2?: string;
  landmark?: string;
  pincode: string;
  items: Array<{
    productVariantId: string;
    quantity: number;
  }>;
}

function normalizeItems(items: CheckoutInput["items"]) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
    throw new CheckoutError("Your cart must contain between 1 and 20 items.", "INVALID_CART");
  }

  const aggregated = new Map<string, number>();

  for (const item of items) {
    if (
      typeof item.productVariantId !== "string" ||
      !item.productVariantId.trim() ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 100
    ) {
      throw new CheckoutError("One or more cart items are invalid.", "INVALID_ITEM");
    }

    const id = item.productVariantId.trim();
    const quantity = (aggregated.get(id) ?? 0) + item.quantity;

    if (!Number.isSafeInteger(quantity) || quantity > 100) {
      throw new CheckoutError("The requested item quantity is too high.", "INVALID_QUANTITY");
    }

    aggregated.set(id, quantity);
  }

  return [...aggregated.entries()]
    .map(([productVariantId, quantity]) => ({ productVariantId, quantity }))
    .sort((a, b) => a.productVariantId.localeCompare(b.productVariantId));
}

function sameCheckoutRequest(
  order: {
    customerName: string;
    customerMobile: string;
    shippingAddress1: string;
    shippingAddress2: string | null;
    landmark: string | null;
    pincode: string;
    items: Array<{ productVariantId: string | null; quantity: number }>;
  },
  input: CheckoutInput,
  items: ReturnType<typeof normalizeItems>,
) {
  const savedItems = order.items
    .map((item) => ({
      productVariantId: item.productVariantId,
      quantity: item.quantity,
    }))
    .sort((a, b) => (a.productVariantId ?? "").localeCompare(b.productVariantId ?? ""));

  return (
    order.customerName === input.customerName.trim() &&
    order.customerMobile === input.customerMobile &&
    order.shippingAddress1 === input.addressLine1.trim() &&
    order.shippingAddress2 === (input.addressLine2?.trim() || null) &&
    order.landmark === (input.landmark?.trim() || null) &&
    order.pincode === input.pincode &&
    savedItems.length === items.length &&
    savedItems.every(
      (item, index) =>
        item.productVariantId === items[index].productVariantId &&
        item.quantity === items[index].quantity,
    )
  );
}

async function getExistingCheckout(
  idempotencyKey: string,
  input: CheckoutInput,
  items: ReturnType<typeof normalizeItems>,
) {
  const order = await prisma.order.findUnique({
    where: { checkoutIdempotencyKey: idempotencyKey },
    include: { items: true },
  });

  if (!order) return null;

  if (!sameCheckoutRequest(order, input, items)) {
    throw new CheckoutError(
      "This checkout key was already used for a different request.",
      "IDEMPOTENCY_KEY_CONFLICT",
    );
  }

  if (order.status !== OrderStatus.PENDING_PAYMENT) {
    throw new CheckoutError(
      "This checkout is no longer available. Please start a new checkout.",
      "CHECKOUT_NOT_PENDING",
    );
  }

  try {
    const reservation = await reserveOrderStock(
      order.id,
      items.map((item) => ({
        productVariantId: item.productVariantId,
        quantity: item.quantity,
      })),
    );

    return {
      order,
      reservation,
      alreadyCreated: true,
    };
  } catch (error) {
    if (error instanceof InventoryError) {
      throw new CheckoutError(error.message, error.code);
    }
    throw error;
  }
}

export async function createCheckout(
  input: CheckoutInput,
  idempotencyKey: string,
) {
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new CheckoutError("A valid Idempotency-Key header is required.", "INVALID_IDEMPOTENCY_KEY");
  }

  const items = normalizeItems(input.items);

  const existing = await getExistingCheckout(idempotencyKey, input, items);
  if (existing) return existing;

  const shipping = await prisma.shippingPincode.findUnique({
    where: { pincode: input.pincode },
    select: {
      pincode: true,
      city: true,
      state: true,
      shippingFeePaise: true,
      isServiceable: true,
    },
  });

  if (!shipping || !shipping.isServiceable) {
    throw new CheckoutError("Delivery is not available at this pincode.", "PINCODE_NOT_SERVICEABLE");
  }

  const variants = await prisma.productVariant.findMany({
    where: {
      id: { in: items.map((item) => item.productVariantId) },
      isActive: true,
      product: { isActive: true },
    },
    select: {
      id: true,
      sku: true,
      packLabel: true,
      pricePaise: true,
      product: { select: { name: true } },
    },
  });

  if (variants.length !== items.length) {
    throw new CheckoutError(
      "One or more products are unavailable. Please refresh your cart.",
      "PRODUCT_UNAVAILABLE",
    );
  }

  const variantMap = new Map(variants.map((variant) => [variant.id, variant]));
  let subtotalPaise = 0;

  const orderItems = items.map((item) => {
    const variant = variantMap.get(item.productVariantId);

    if (!variant || !Number.isSafeInteger(variant.pricePaise) || variant.pricePaise < 0) {
      throw new CheckoutError("A product price is invalid.", "INVALID_PRODUCT_PRICE");
    }

    const lineTotalPaise = variant.pricePaise * item.quantity;

    if (!Number.isSafeInteger(lineTotalPaise) || lineTotalPaise > 2_000_000_000) {
      throw new CheckoutError("The cart total is too large.", "CART_TOTAL_INVALID");
    }

    subtotalPaise += lineTotalPaise;

    return {
      productVariantId: variant.id,
      productName: variant.product.name,
      variantLabel: variant.packLabel,
      sku: variant.sku,
      unitPricePaise: variant.pricePaise,
      quantity: item.quantity,
      lineTotalPaise,
    };
  });

  const totalPaise = subtotalPaise + shipping.shippingFeePaise;

  if (
    !Number.isSafeInteger(shipping.shippingFeePaise) ||
    shipping.shippingFeePaise < 0 ||
    !Number.isSafeInteger(totalPaise) ||
    totalPaise <= 0 ||
    totalPaise > 2_000_000_000
  ) {
    throw new CheckoutError("The checkout total is invalid.", "CHECKOUT_TOTAL_INVALID");
  }

  let order;

  try {
    order = await prisma.order.create({
      data: {
        orderNumber: `MNS-${Date.now()}-${randomBytes(4).toString("hex").toUpperCase()}`,
        checkoutIdempotencyKey: idempotencyKey,
        status: OrderStatus.PENDING_PAYMENT,
        customerName: input.customerName.trim(),
        customerMobile: input.customerMobile,
        shippingAddress1: input.addressLine1.trim(),
        shippingAddress2: input.addressLine2?.trim() || null,
        landmark: input.landmark?.trim() || null,
        pincode: shipping.pincode,
        city: shipping.city,
        state: shipping.state,
        subtotalPaise,
        shippingFeePaise: shipping.shippingFeePaise,
        taxPaise: 0,
        totalPaise,
        items: { create: orderItems },
      },
      include: { items: true },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const duplicate = await getExistingCheckout(idempotencyKey, input, items);
      if (duplicate) return duplicate;
    }
    throw error;
  }

  try {
    const reservation = await reserveOrderStock(
      order.id,
      items.map((item) => ({
        productVariantId: item.productVariantId,
        quantity: item.quantity,
      })),
    );

    return {
      order,
      reservation,
      alreadyCreated: false,
    };
  } catch (error) {
    await prisma.order.updateMany({
      where: {
        id: order.id,
        status: OrderStatus.PENDING_PAYMENT,
      },
      data: { status: OrderStatus.CANCELLED },
    });

    if (error instanceof InventoryError) {
      throw new CheckoutError(error.message, error.code);
    }

    throw error;
  }
}
