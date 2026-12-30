import { publicProduct } from "./product.service.js";
import { postalOffices } from "./postal-directory.js";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { customerFee, feePaise, origin, services, shippingPolicy, type Service } from "./shipping-policy.js";

export type Cart = { pincode: string; items: { productVariantId: string; quantity: number }[] };
type Tx = Prisma.TransactionClient;

async function destination(tx: Tx, pincode: string) {
  const listedOffices = postalOffices(pincode);
  if (listedOffices && !listedOffices.some(office =>
    !/^(NA|N\/A|NULL)$/i.test(office.state.trim()) &&
    !/^(NA|N\/A|NULL)$/i.test(office.district.trim()) &&
    usablePlace(office.state) &&
    usablePlace(office.district)
  )) return null;
  const parcel = shippingPolicy()?.destinations[pincode]?.parcel;
  if (parcel) {
    const offices = postalOffices(pincode);
    if (!offices?.some(o => o.state.toLowerCase() === parcel.state.toLowerCase())) return null;
    return { pincode, city: parcel.city, state: parcel.state, isServiceable: parcel.serviceable };
  }
  return tx.shippingPincode.findUnique({
    where: { pincode },
    select: { pincode: true, city: true, state: true, isServiceable: true },
  });
}

function usablePlace(value: string) {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.length <= 100 && /\p{L}/u.test(trimmed);
}

export async function checkPincodeServiceability(pincode: string) {
  const pin = await destination(prisma, pincode);
  const config = shippingPolicy()?.destinations[pincode];
  const offices = postalOffices(pincode);
  const reason = offices?.length === 0 ? "PIN_NOT_LISTED"
    : !config ? "TARIFF_UNVERIFIED"
    : !pin?.isServiceable || !usablePlace(pin.city) || !usablePlace(pin.state) ||
      !(config.standard || config.express) ? "UNSUPPORTED" : null;
  return {
    serviceable: !reason, reason, pincode, offices,
    listed: offices ? offices.length > 0 : null,
    parcelServiceable: pin?.isServiceable ?? null,
    tariffConfigured: !!config,
    standard: !reason && !!config?.standard,
    express: !reason && !!config?.express,
    city: pin?.city.trim(), state: pin?.state.trim(),
  };
}

export async function loadCart(tx: Tx, { pincode, items }: Cart) {
  const policy = shippingPolicy();
  const rules = policy?.destinations[pincode];
  if (postalOffices(pincode)?.length === 0 || !rules || !policy || !items.length || items.length > 20 ||
      new Set(items.map(i => i.productVariantId)).size !== items.length) return null;
  const pin = await destination(tx, pincode);
  if (!pin?.isServiceable || !usablePlace(pin.city) || !usablePlace(pin.state)) return null;
  const variants = await tx.productVariant.findMany({
    where: {
      id: { in: items.map(i => i.productVariantId) },
      isActive: true, product: publicProduct,
    },
    select: {
      id: true, pricePaise: true, stockQuantity: true, unitShippingWeightGrams: true,
      sku: true, packLabel: true, unitLengthMm: true, unitWidthMm: true, unitHeightMm: true, capacityMl: true,
      product: { select: { name: true, catalogueVersion: true, categoryId: true } },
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
  const tariff = feePaise(serviceId, rules.zone, grams, rule);
  if (!tariff) return null;
  const subtotal = lines.reduce((sum, line) => sum + line.variant.pricePaise * line.quantity, 0);
  if (!Number.isSafeInteger(subtotal) || subtotal <= 0) return null;
  const shippingFeePaise = customerFee(subtotal, serviceId, tariff, policy.freeServices);
  const fields = {
    quoteGroupId, service: services[serviceId].service, destinationPincode: pin.pincode,
    actualWeightGrams: grams, volumetricWeightGrams: 0, chargeableWeightGrams: grams,
    shippingFeePaise, isAvailable: true, tariffVersion: policy.version,
    tariffSource: policy.verifiedTable, expiresAt,
  };
  const contents = lines.map(({variant, quantity}) => [variant.id, quantity,
    variant.unitShippingWeightGrams, variant.unitLengthMm, variant.unitWidthMm, variant.unitHeightMm,
    variant.capacityMl, variant.sku, variant.packLabel, variant.product.name, variant.product.catalogueVersion]);
  const binding = digest([origin, tariff, fields, rules.zone, rule, policy.ttlSeconds, contents]);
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
    const offices = postalOffices(request.pincode);
    const reason = offices?.length === 0 ? "PIN_NOT_LISTED"
      : !shippingPolicy()?.destinations[request.pincode] ? "TARIFF_UNVERIFIED"
      : options.some(option => option.available) ? null : "UNSUPPORTED";
    return { offices, reason, destination: request.pincode, city: cart?.pin.city.trim(), state: cart?.pin.state.trim(), serverTime: new Date(), options };
  });
}
