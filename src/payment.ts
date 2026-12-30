import { timestamp } from './shipping'
import type { checkout } from './checkout'

export type Reservation = NonNullable<
  Awaited<ReturnType<typeof checkout>>['reservation']
> & { until: number }
export const methods = {
  upi: 'UPI',
  card: 'Credit or debit card',
  netbanking: 'Net banking',
  wallet: 'Wallet',
  qr: 'Dynamic UPI QR',
  link: 'Shareable payment link',
} as const
export type Method = keyof typeof methods
export type PaymentMode = Method | 'checkout'
export type Session<M extends PaymentMode = Method> = {
  gatewayOrderId: string
  serverTime: number
  method: M
  expiresAt: number
  until: number
  reference: string
}
export type Result =
  | 'pending'
  | 'cancelled'
  | 'failed'
  | 'expired'
  | 'reconciliation'
  | 'confirmed'
export type PaymentSource<M extends PaymentMode = Method> = {
  initiate: (
    request: { orderId: string; method: M; key: string },
    signal: AbortSignal,
  ) => Promise<unknown>
  status: (
    request: { orderId: string; gatewayOrderId: string },
    signal: AbortSignal,
  ) => Promise<unknown>
}
function invalid(): never {
  throw new Error('Invalid payment response')
}
function record(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function identifier(v: unknown) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v))
    return invalid()
  return v
}
export function envelope(value: unknown, order: Reservation) {
  if (!record(value) || value.success !== true || !record(value.data))
    return invalid()
  const data = value.data
  if (
    data.orderId !== order.orderId ||
    data.orderNumber !== order.orderNumber ||
    data.amountPaise !== order.amountPaise ||
    !Number.isSafeInteger(data.amountPaise) ||
    order.amountPaise <= 0 ||
    data.currency !== 'INR' ||
    data.currency !== order.currency ||
    timestamp(data.reservationExpiresAt) !== order.expiresAt
  )
    return invalid()
  const serverTime = timestamp(data.serverTime)
  if (serverTime < order.serverTime) return invalid()
  return { data, serverTime }
}

export async function initiate<M extends PaymentMode>(
  source: PaymentSource<M>,
  order: Reservation,
  method: M,
  key: string,
  signal: AbortSignal,
): Promise<Session<M>> {
  if (
    (method !== 'checkout' && !Object.hasOwn(methods, method)) ||
    Date.now() >= order.until
  )
    return invalid()
  signal.throwIfAborted()
  const start = Date.now()
  const response = await source.initiate(
    { orderId: order.orderId, method, key: identifier(key) },
    signal,
  )
  signal.throwIfAborted()
  const { data, serverTime } = envelope(response, order)
  const expiresAt = timestamp(data.expiresAt)
  if (
    data.reconciliationStatus !== 'CLEAR' ||
    data.method !== method ||
    data.paymentStatus !== 'PENDING' ||
    data.orderStatus !== 'PENDING_PAYMENT' ||
    expiresAt <= serverTime ||
    expiresAt > order.expiresAt
  )
    return invalid()
  // Opaque references only. Never render provider HTML, URLs or payment payloads.
  return {
    method,
    serverTime,
    gatewayOrderId: identifier(data.gatewayOrderId),
    reference: identifier(data.reference),
    expiresAt,
    until: Math.min(order.until, start + (expiresAt - serverTime)),
  }
}

// A callback can trigger this read, but supplies no evidence of capture.
export async function verify(
  source: PaymentSource,
  order: Reservation,
  session: Session,
  signal: AbortSignal,
): Promise<Result> {
  signal.throwIfAborted()
  const response = await source.status(
    { orderId: order.orderId, gatewayOrderId: session.gatewayOrderId },
    signal,
  )
  signal.throwIfAborted()
  const { data, serverTime } = envelope(response, order)
  if (
    serverTime < session.serverTime ||
    data.gatewayOrderId !== session.gatewayOrderId ||
    data.method !== session.method ||
    timestamp(data.expiresAt) !== session.expiresAt
  )
    return invalid()
  const { paymentStatus, orderStatus, reconciliationStatus } = data
  const expired = serverTime >= session.expiresAt || Date.now() >= session.until
  if (reconciliationStatus === 'REQUIRED') return 'reconciliation'
  if (reconciliationStatus !== 'CLEAR') return invalid()
  if (paymentStatus === 'CAPTURED') {
    identifier(data.gatewayPaymentId)
    const captured = timestamp(data.capturedAt)
    if (captured > serverTime || captured < session.serverTime) return invalid()
    if (expired || captured >= session.expiresAt || orderStatus !== 'CONFIRMED')
      return 'reconciliation'
    return 'confirmed'
  }
  if (orderStatus === 'EXPIRED') return 'expired'
  if (orderStatus !== 'PENDING_PAYMENT') return invalid()
  if (expired || paymentStatus === 'EXPIRED') return 'expired'
  switch (paymentStatus) {
    case 'FAILED':
      return 'failed'
    case 'CANCELLED':
      return 'cancelled'
    case 'PENDING':
    case 'AUTHORIZED':
      return 'pending'
    default:
      return invalid()
  }
}
