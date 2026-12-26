import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { feePaise, origin, services, shippingPolicy, type Service } from "./shipping-policy.js";

export type Cart = { pincode: string; items: { productVariantId: string; quantity: number }[] };
type Tx = Prisma.TransactionClient;

async function destination(tx: Tx, pincode: string) {
  return tx.shippingPincode.findUnique({
    where: { pincode },
    select: { pincode: true, city: true, state: true, isServiceable: true },
  });
}

export async function checkPincodeServiceability(pincode: string) {
  const pin = await destination(prisma, pincode);
  const config = shippingPolicy()?.destinations[pincode];
  return pin?.isServiceable && (config?.standard || config?.express)
    ? { serviceable: true, pincode, city: pin.city, state: pin.state }
    : { serviceable: false, pincode };
}

export async function loadCart(tx: Tx, { pincode, items }: Cart) {
  const policy = shippingPolicy();
  const rules = policy?.destinations[pincode];
  if (!rules || !policy || !items.length || items.length > 20 ||
      new Set(items.map(i => i.productVariantId)).size !== items.length) return null;
  const pin = await destination(tx, pincode);
  if (!pin?.isServiceable) return null;
  const variants = await tx.productVariant.findMany({
    where: {
      id: { in: items.map(i => i.productVariantId) },
      isActive: true, product: { isActive: true },
    },
    select: {
      id: true, pricePaise: true, stockQuantity: true, unitShippingWeightGrams: true,
      sku: true, packLabel: true, unitLengthMm: true, unitWidthMm: true, unitHeightMm: true, capacityMl: true,
      product: { select: { name: true, catalogueVersion: true } },
    },
  });
  const byId = new Map(variants.map(v => [v.id, v]));
  if (byId.size !== items.length || items.some(i => !byId.has(i.productVariantId))) return null;
  const lines = [...items].sort((a,b) => a.productVariantId.localeCompare(b.productVariantId))
    .map(i => ({ variant: byId.get(i.productVariantId)!, quantity: i.quantity }));
  let grams = 0;
  for (const { variant, quantity } of lines) {
    const weight = variant.unitShippingWeightGrams;
    if (!weight || !Number.isSafeInteger(weight) || weight < 1 ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) return null;
    grams += weight * quantity;
  }
  return { pin, policy, rules, lines, grams };
}

export type LoadedCart = NonNullable<Awaited<ReturnType<typeof loadCart>>>;
function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("base64url");
}

// The database is the authority. Rebuild the opaque ID from the stored random group
// and current cart so even equal-weight substitutions invalidate the lookup result.
export function quoteData(cart: LoadedCart, serviceId: Service, quoteGroupId: string, expiresAt: Date) {
  const { policy, rules, grams, pin, lines } = cart;
  const rule = rules[serviceId];
  const shippingFeePaise = feePaise(serviceId, rules.zone, grams, rule);
  if (!shippingFeePaise) return null;
  const fields = {
    quoteGroupId, service: services[serviceId].service, destinationPincode: pin.pincode,
    actualWeightGrams: grams, volumetricWeightGrams: 0, chargeableWeightGrams: grams,
    shippingFeePaise, isAvailable: true, tariffVersion: policy.version,
    tariffSource: policy.verifiedTable, expiresAt,
  };
  const contents = lines.map(({variant, quantity}) => [variant.id, quantity,
    variant.unitShippingWeightGrams, variant.unitLengthMm, variant.unitWidthMm, variant.unitHeightMm,
    variant.capacityMl, variant.sku, variant.packLabel, variant.product.name, variant.product.catalogueVersion]);
  const binding = digest([origin, fields, rules.zone, rule, policy.ttlSeconds, contents]);
  const prices = digest(lines.map(line => line.variant.pricePaise));
  return { ...fields, id: binding + "." + prices };
}

export async function quoteShipping(request: Cart) {
  return prisma.$transaction(async tx => {
    const cart = await loadCart(tx, request);
    const group = randomUUID();
    const now = Date.now();
    const options = [];
    for (const serviceId of ["standard", "express"] as const) {
      const base = { serviceId, serviceName: services[serviceId].serviceName };
      const quote = cart && quoteData(cart, serviceId, group, new Date(now + cart.policy.ttlSeconds * 1000));
      if (!quote) {
        options.push({ ...base, available: false, quoteId: null, shippingFeePaise: null,
          expiresAt: null, unavailableReason: "Delivery unavailable for this destination or parcel." });
        continue;
      }
      await tx.shippingQuote.create({ data: quote });
      options.push({ ...base, available: true, quoteId: quote.id, shippingFeePaise: quote.shippingFeePaise,
        expiresAt: quote.expiresAt, unavailableReason: null });
    }
    return { destination: request.pincode, serverTime: new Date(), options };
  });
}
