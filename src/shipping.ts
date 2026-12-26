import { validPin } from './delivery'

export const services = {
  standard: 'India Post Parcel',
  express: 'Speed Post Parcel',
} as const
type Service = keyof typeof services
export type QuoteRequest = {
  pincode: string
  items: { productVariantId: string; quantity: number }[]
}
type Option = { serviceId: Service } & (
  | { available: false; reason: string }
  | {
      available: true
      quoteId: string
      shippingFeePaise: number
      expiresAt: number
    }
)
export type ShippingChoice = Extract<Option, { available: true }>
export type Quote = { options: Option[]; serverTime: number }
export type QuoteSource = (
  request: QuoteRequest,
  signal: AbortSignal,
) => Promise<unknown>

function invalid(): never {
  throw new Error('Invalid shipping quote')
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function timestamp(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
  )
    return invalid()
  const time = Date.parse(value)
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString() !==
      (value.includes('.') ? value : value.slice(0, -1) + '.000Z')
  )
    return invalid()
  return time
}

function decodeOption(value: unknown): Option {
  if (!record(value)) return invalid()
  const {
    serviceId,
    serviceName,
    available,
    quoteId,
    shippingFeePaise,
    expiresAt,
    unavailableReason,
  } = value
  if (
    (serviceId !== 'standard' && serviceId !== 'express') ||
    serviceName !== services[serviceId]
  )
    return invalid()
  if (available === false) {
    if (
      quoteId !== null ||
      shippingFeePaise !== null ||
      expiresAt !== null ||
      typeof unavailableReason !== 'string' ||
      !unavailableReason.trim()
    )
      return invalid()
    return { serviceId, available, reason: unavailableReason }
  }
  if (
    available !== true ||
    typeof quoteId !== 'string' ||
    !quoteId.trim() ||
    typeof shippingFeePaise !== 'number' ||
    !Number.isSafeInteger(shippingFeePaise) ||
    shippingFeePaise <= 0 ||
    unavailableReason !== null
  )
    return invalid()
  return {
    serviceId,
    available,
    quoteId,
    shippingFeePaise,
    expiresAt: timestamp(expiresAt),
  }
}

// Validate responses from both API and preview transports.
export async function requestQuote(
  source: QuoteSource,
  request: QuoteRequest,
  signal: AbortSignal,
): Promise<Quote> {
  if (!validPin(request.pincode) || !request.items.length) return invalid()
  signal.throwIfAborted()
  const body = await source(request, signal)
  signal.throwIfAborted()
  if (!record(body) || body.success !== true || !record(body.data))
    return invalid()
  const { destination, serverTime, options } = body.data
  if (
    destination !== request.pincode ||
    !Array.isArray(options) ||
    options.length !== 2
  )
    return invalid()
  const decoded = options.map(decodeOption)
  if (
    decoded[0].serviceId === decoded[1].serviceId ||
    (decoded[0].available &&
      decoded[1].available &&
      decoded[0].quoteId === decoded[1].quoteId)
  )
    return invalid()
  return { serverTime: timestamp(serverTime), options: decoded }
}

// Refresh the whole set at the earliest expiry so selection never mixes quote versions.
export function quoteLifetime(quote: Quote) {
  return Math.min(
    ...quote.options.map(o =>
      o.available ? o.expiresAt - quote.serverTime : Infinity,
    ),
  )
}

export function apiQuote(origin: string): QuoteSource {
  const base = new URL(origin)
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.pathname !== '/' ||
    base.search ||
    base.hash
  ) {
    throw new Error('Invalid shipping API origin')
  }

  return async (request, signal) => {
    const response = await fetch(new URL('/api/shipping/quote', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    })

    if (!response.ok) {
      throw new Error('Shipping request failed')
    }

    return response.json()
  }
}
