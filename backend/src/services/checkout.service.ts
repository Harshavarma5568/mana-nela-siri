import { services, type Service } from "./shipping-policy.js";
import { integrationProductGst, oilLineGst, productGstRateBps } from "./product-gst.js";
import { loadCart, quoteData } from "./shipping.service.js";
import { randomBytes } from "node:crypto";
import { OrderStatus, Prisma } from "@prisma/client";

import { prisma } from "../config/prisma.js";
import {
  InventoryError,
  reserveStockInTransaction, serializableTransaction,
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

function deliveryLine(input: CheckoutInput) {
  return [input.house, input.street].join(", ");
}

export interface CheckoutInput {
  shippingQuoteId: string;
  shippingServiceId: Service;
  customerName: string;
  customerMobile: string;
  house: string;
  street: string;
  locality: string;
  city: string;
  state: string;
  landmark?: string;
  pincode: string;
  items: Array<{
    productVariantId: string;
    quantity: number;
  }>;
}

function sameCheckoutRequest(
  order: {
    shippingQuoteId: string | null;
    shippingService: string | null;
    customerName: string;
    customerMobile: string;
    city: string;
    state: string;
    shippingAddress1: string;
    shippingAddress2: string | null;
    landmark: string | null;
    pincode: string;
    items: Array<{ productVariantId: string | null; quantity: number }>;
  },
  input: CheckoutInput,
  items: CheckoutInput["items"],
) {
  const savedItems = order.items
    .map((item) => ({
      productVariantId: item.productVariantId,
      quantity: item.quantity,
    }))
    .sort((a, b) => (a.productVariantId ?? "").localeCompare(b.productVariantId ?? ""));

  return (
    order.shippingQuoteId === input.shippingQuoteId &&
    order.shippingService === services[input.shippingServiceId].service &&
    order.customerName === input.customerName.trim() &&
    order.customerMobile === input.customerMobile &&
    order.city === input.city && order.state === input.state &&
    order.shippingAddress1 === deliveryLine(input) &&
    order.shippingAddress2 === input.locality &&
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
  items: CheckoutInput["items"],
) {
  const order = await prisma.order.findUnique({
    where: { checkoutIdempotencyKey: idempotencyKey },
    include: { items: true, stockReservations: true },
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

  const holds = order.stockReservations;
  if (holds.length !== items.length || !items.every(item => holds.some(h =>
    h.productVariantId === item.productVariantId && h.quantity === item.quantity &&
    h.status === "ACTIVE" && h.expiresAt.getTime() > Date.now()
  ))) throw new CheckoutError("Reservation no longer active.", "STOCK");
  return { order, reservation: { expiresAt: holds[0].expiresAt }, alreadyCreated: true };
}

function invalidQuote(): never {
  throw new CheckoutError("Shipping changed or expired. Check delivery again.", "QUOTE");
}

async function calculate(tx: Prisma.TransactionClient, input: CheckoutInput) {
  const quote = await tx.shippingQuote.findUnique({
    where: { id: input.shippingQuoteId }, include: { order: { select: { id: true } } },
  });
  if (!quote || quote.order || !quote.isAvailable || quote.unavailableReason !== null ||
      quote.expiresAt.getTime() <= Date.now()) invalidQuote();
  // Owner edits always update the parent. Hold shared locks through reservation
  // so a concurrent edit either waits or forces a serializable retry.
  if (!input.items.length) invalidQuote();
  await tx.$queryRaw`SELECT p."id" FROM "Product" p JOIN "ProductVariant" v
    ON v."productId" = p."id" WHERE v."id" IN (${Prisma.join(input.items.map(i => i.productVariantId))})
    ORDER BY p."id" FOR SHARE OF p`;
  const cart = await loadCart(tx, input);
  if (!cart || cart.pin.city.trim() !== input.city || cart.pin.state.trim() !== input.state) invalidQuote();
  const expected = quoteData(cart, input.shippingServiceId, quote.quoteGroupId, quote.expiresAt);
  if (!expected || expected.id.split(".")[0] !== quote.id.split(".")[0] ||
      expected.service !== quote.service || expected.destinationPincode !== quote.destinationPincode ||
      expected.tariffVersion !== quote.tariffVersion || expected.tariffSource !== quote.tariffSource ||
      expected.actualWeightGrams !== quote.actualWeightGrams ||
      expected.volumetricWeightGrams !== quote.volumetricWeightGrams ||
      expected.chargeableWeightGrams !== quote.chargeableWeightGrams ||
      expected.shippingFeePaise !== quote.shippingFeePaise) invalidQuote();
  if (expected.id !== quote.id) throw new CheckoutError("Prices changed.", "PRICE");

  const gstEnabled = integrationProductGst(cart.policy.version);
  if (gstEnabled && cart.lines.some(({ variant }) => variant.product.categoryId !== "oils"))
    throw new CheckoutError("Tax rate not configured for a product in your bag.", "PRICE");
  const items = cart.lines.map(({variant, quantity}) => {
    if (variant.stockQuantity < quantity) throw new CheckoutError("Insufficient stock.", "STOCK");
    const unitPricePaise = variant.pricePaise;
    if (!Number.isSafeInteger(unitPricePaise) || unitPricePaise <= 0)
      throw new CheckoutError("Invalid price.", "PRICE");
    return {
      productVariantId: variant.id, productName: variant.product.name, variantLabel: variant.packLabel,
      sku: variant.sku, unitPricePaise, quantity, lineTotalPaise: quantity * unitPricePaise,
    };
  });
  const subtotalPaise = items.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const shippingFeePaise = expected.shippingFeePaise;
  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise <= 0 || subtotalPaise > 2_000_000_000)
    throw new CheckoutError("Invalid subtotal.", "PRICE");
  const taxPaise = gstEnabled
    ? items.reduce((sum, item) => sum + oilLineGst(item.lineTotalPaise), 0)
    : 0;
  const totalPaise = subtotalPaise + shippingFeePaise + taxPaise;
  if (!Number.isSafeInteger(totalPaise) || totalPaise > 2_000_000_000)
    throw new CheckoutError("Invalid total.", "PRICE");
  return {
    pin: cart.pin, quote, items,
    amounts: { subtotalPaise, shippingFeePaise, taxPaise, totalPaise },
    gstEnabled,
  };
}

export async function reviewCheckout(input: CheckoutInput) {
  const { items, amounts, gstEnabled } = await serializableTransaction(tx => calculate(tx, input));
  return { items, ...amounts, ...(gstEnabled ? { productGstRateBps } : {}) };
}

export async function createCheckout(input: CheckoutInput, idempotencyKey: string) {
  if (!idempotencyKey.trim() || idempotencyKey.length > 128)
    throw new CheckoutError("Invalid checkout key.", "INVALID_IDEMPOTENCY_KEY");

  const sorted = [...input.items].sort((a,b) => a.productVariantId.localeCompare(b.productVariantId));
  const existing = await getExistingCheckout(idempotencyKey, input, sorted);
  if (existing) return existing;

  try {
    return await serializableTransaction(async tx => {
      const { pin, quote, items, amounts } = await calculate(tx, input);
      const order = await tx.order.create({
        data: {
          orderNumber: "MNS-" + Date.now() + "-" + randomBytes(4).toString("hex").toUpperCase(),
          checkoutIdempotencyKey: idempotencyKey,
          shippingQuoteId: quote.id, shippingService: quote.service,
          status: OrderStatus.PENDING_PAYMENT,
          customerName: input.customerName.trim(), customerMobile: input.customerMobile,
          shippingAddress1: deliveryLine(input), shippingAddress2: input.locality,
          landmark: input.landmark?.trim() || null,
          pincode: pin.pincode, city: pin.city.trim(), state: pin.state.trim(),
          ...amounts, items: { create: items },
        },
        include: { items: true },
      });
      const reservation = await reserveStockInTransaction(tx, order.id, sorted);
      if (quote.expiresAt.getTime() <= Date.now()) invalidQuote();
      return { order, reservation, alreadyCreated: false };
    });
  } catch (error) {
    if (error instanceof InventoryError) throw new CheckoutError(error.message, "STOCK");
    // A concurrent winner may have committed between the initial read and a retry.
    if (error instanceof CheckoutError ||
        (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
      const winner = await getExistingCheckout(idempotencyKey, input, sorted);
      if (winner) return winner;
      if (!(error instanceof CheckoutError)) invalidQuote();
    }
    throw error;
  }
}
