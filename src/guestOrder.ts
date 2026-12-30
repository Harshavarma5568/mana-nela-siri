import type { Review } from './checkout'
import type { Reservation } from './payment'
import { timestamp, type ShippingChoice } from './shipping'

export const stages = {
  awaiting_packing: 'Awaiting packing',
  packing: 'Packing',
  ready_for_dispatch: 'Ready for dispatch',
  dispatched: 'Dispatched',
  in_transit: 'In transit',
  delivered: 'Delivered',
} as const
export const customerStages = {
  awaiting_packing: 'Order Confirmed',
  packing: 'Order Confirmed',
  ready_for_dispatch: 'Packed',
  dispatched: 'Dispatched',
  in_transit: 'Dispatched',
  delivered: 'Delivered',
}
export type Stage = keyof typeof stages
export const trackingSite = 'https://www.indiapost.gov.in/'
export type Receipt = {
  order: Reservation
  review: Review
  service: ShippingChoice['serviceId']
}
type Access = { orderNumber: string; proof: string }
type Read = (access: Access, signal: AbortSignal) => Promise<unknown>
export type GuestAccess = { proof: string; order: Read; shipment: Read }
export type Shipment = {
  stage: Stage
  updatedAt: number
  consignment: string | null
}

function invalid(): never {
  throw Error('Invalid guest response')
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

async function read(
  source: Read,
  proof: string,
  receipt: Receipt,
  signal: AbortSignal,
) {
  if (!proof?.trim()) return 'unavailable'
  signal.throwIfAborted()
  const { orderId, orderNumber } = receipt.order
  const response = await source({ proof, orderNumber }, signal)
  signal.throwIfAborted()
  if (!record(response)) return invalid()
  if (response.success === false && response.code === 'UNAVAILABLE')
    return 'unavailable'
  if (response.success !== true || !record(response.data)) return invalid()
  const data = response.data
  if (
    data.orderId !== orderId ||
    data.orderNumber !== orderNumber ||
    data.shippingServiceId !== receipt.service
  )
    return invalid()
  if (
    data.paymentStatus === 'PENDING' ||
    data.reconciliationStatus === 'REQUIRED'
  )
    return 'pending'
  if (
    data.paymentStatus !== 'CAPTURED' ||
    data.orderStatus !== 'CONFIRMED' ||
    data.reconciliationStatus !== 'CLEAR'
  )
    return invalid()
  return data
}

// Compare with the validated reservation snapshot, never the current cart or catalogue.
export async function readGuestOrder(
  access: GuestAccess,
  receipt: Receipt,
  signal: AbortSignal,
) {
  const data = await read(access.order, access.proof, receipt, signal)
  if (typeof data === 'string') return data
  const { review, order } = receipt
  if (
    data.currency !== order.currency ||
    data.totalPaise !== order.amountPaise ||
    data.subtotalPaise !== review.subtotalPaise ||
    data.shippingFeePaise !== review.shippingFeePaise ||
    data.taxPaise !== review.taxPaise ||
    !Array.isArray(data.items) ||
    data.items.length !== review.items.length
  )
    return invalid()
  const seen = new Set<string>()
  for (const row of data.items as unknown[]) {
    if (!record(row)) return invalid()
    const item = review.items.find(
      i => i.productVariantId === row.productVariantId,
    )
    if (
      !item ||
      seen.has(item.productVariantId) ||
      item.productName !== row.productName ||
      item.sku !== row.sku ||
      item.variantLabel !== row.variantLabel ||
      item.unitPricePaise !== row.unitPricePaise ||
      item.quantity !== row.quantity ||
      item.lineTotalPaise !== row.lineTotalPaise
    )
      return invalid()
    seen.add(item.productVariantId)
  }
  return 'confirmed'
}

function isStage(value: unknown): value is Stage {
  return typeof value === 'string' && Object.hasOwn(stages, value)
}
export async function readShipment(
  access: GuestAccess,
  receipt: Receipt,
  signal: AbortSignal,
): Promise<Shipment | 'pending' | 'unavailable'> {
  const data = await read(access.shipment, access.proof, receipt, signal)
  if (typeof data === 'string') return data
  if (data.status === 'pending') return 'pending'
  const { status, consignmentNumber, carrier } = data
  if (!isStage(status) || carrier !== 'India Post') return invalid()
  const updatedAt = timestamp(data.updatedAt)
  if (
    updatedAt < receipt.order.serverTime ||
    updatedAt > timestamp(data.serverTime)
  )
    return invalid()
  const shipped =
    status === 'dispatched' || status === 'in_transit' || status === 'delivered'
  if (consignmentNumber === null) {
    if (shipped) return invalid()
  } else if (
    !shipped ||
    typeof consignmentNumber !== 'string' ||
    !/^[A-Z0-9-]{6,32}$/.test(consignmentNumber)
  )
    return invalid()
  // Never navigate to a URL supplied by an order response.
  return { stage: status, updatedAt, consignment: consignmentNumber }
}
