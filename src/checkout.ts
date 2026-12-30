import { validPin, validMobile, validPlace } from './delivery'
import { maxLines, maxUnits } from './apiCart'
import { timestamp, type QuoteRequest, type ShippingChoice } from './shipping'

export type Guest = {
  customerName: string
  customerMobile: string
  house: string
  street: string
  locality: string
  city: string
  state: string
  landmark?: string
}
export function guestErrors(guest: Guest) {
  const errors: Partial<Record<keyof Guest, string>> = {}
  const name = guest.customerName.trim()
  if (
    name.length < 2 ||
    name.length > 100 ||
    !/^\p{L}[\p{L}\p{M} .'\u2019-]*$/u.test(name)
  )
    errors.customerName = 'Enter a name of 2 to 100 characters using letters.'
  if (!validMobile(guest.customerMobile))
    errors.customerMobile = 'Enter 10 digits starting with 6 to 9.'
  const house = guest.house.trim()
  if (house.length > 98 || !/\p{N}|\p{L}.*\p{L}/u.test(house))
    errors.house =
      'Enter a door number or describe the home in up to 98 characters.'
  for (const key of ['street', 'locality', 'city', 'state'] as const) {
    if (!validPlace(guest[key]))
      errors[key] = 'Enter 2 to 100 characters including letters.'
  }
  if (
    !errors.street &&
    guest.street.trim().toLowerCase() === guest.city.trim().toLowerCase()
  )
    errors.street = 'Enter the street, road or building, beyond the town name.'
  if ((guest.landmark?.length ?? 0) > 120)
    errors.landmark = 'Use up to 120 characters.'
  return errors
}

export type CheckoutRequest = Guest &
  QuoteRequest & {
    shippingQuoteId: string
    shippingServiceId: ShippingChoice['serviceId']
  }
export type CheckoutContext = {
  origin: string
  choice: ShippingChoice
  prices: number[]
  deadline: number
}
type Action =
  | { kind: 'review' }
  | { kind: 'reserve'; key: string; review: Review; recovery?: boolean }
export type CheckoutSource = (
  body: CheckoutRequest,
  action: Action,
  signal: AbortSignal,
) => Promise<{ status: number; body: unknown }>
export class ReviewError extends Error {}
export class Conflict extends Error {}
export const holdMs = 5 * 60 * 1000
function invalid(): never {
  throw new Error('Invalid checkout response')
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return invalid()
  return value
}
function amount(value: unknown, minimum = 1) {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    return invalid()
  return value
}
function decodeReview(
  data: Record<string, unknown>,
  request: CheckoutRequest,
  context: CheckoutContext,
) {
  if (
    data.currency !== 'INR' ||
    data.shippingQuoteId !== request.shippingQuoteId ||
    data.shippingServiceId !== request.shippingServiceId ||
    !Array.isArray(data.items) ||
    data.items.length !== request.items.length
  )
    return invalid()
  const seen = new Set<string>()
  const items = data.items.map((item: unknown) => {
    if (!object(item)) return invalid()
    const id = text(item.productVariantId)
    const index = request.items.findIndex(line => line.productVariantId === id)
    if (
      index < 0 ||
      seen.has(id) ||
      item.quantity !== request.items[index].quantity
    )
      return invalid()
    seen.add(id)
    const unitPricePaise = amount(item.unitPricePaise)
    const quantity = amount(item.quantity)
    if (unitPricePaise !== context.prices[index])
      throw new Conflict('Prices changed. Refresh the bag and review again.')
    if (amount(item.lineTotalPaise) !== quantity * unitPricePaise)
      return invalid()
    return {
      productVariantId: id,
      productName: text(item.productName),
      variantLabel: text(item.variantLabel),
      sku: text(item.sku),
      quantity,
      unitPricePaise,
      lineTotalPaise: quantity * unitPricePaise,
    }
  })
  const subtotalPaise = amount(data.subtotalPaise)
  const shippingFeePaise = amount(data.shippingFeePaise, 0)
  const taxPaise = amount(data.taxPaise, 0)
  const totalPaise = amount(data.totalPaise)
  if (
    subtotalPaise !==
      items.reduce((sum, line) => sum + line.lineTotalPaise, 0) ||
    shippingFeePaise !== context.choice.shippingFeePaise ||
    totalPaise !== subtotalPaise + shippingFeePaise + taxPaise
  )
    return invalid()
  const productGstRateBps = data.productGstRateBps
  if (
    productGstRateBps !== undefined &&
    (productGstRateBps !== 500 ||
      taxPaise !==
        items.reduce(
          (sum, line) => sum + Math.floor((line.lineTotalPaise + 10) / 20),
          0,
        ))
  )
    return invalid()
  return {
    items,
    subtotalPaise,
    shippingFeePaise,
    taxPaise,
    totalPaise,
    ...(productGstRateBps === 500 ? { productGstRateBps: 500 as const } : {}),
  }
}
export type Review = ReturnType<typeof decodeReview>
export async function checkout(
  source: CheckoutSource,
  request: CheckoutRequest,
  context: CheckoutContext,
  action: Action,
  signal: AbortSignal,
) {
  const { items, pincode } = request
  if (
    Object.keys(guestErrors(request)).length ||
    !validPin(pincode) ||
    !items.length ||
    items.length > maxLines ||
    new Set(items.map(i => i.productVariantId)).size !== items.length ||
    items.some(
      i =>
        !i.productVariantId.trim() ||
        i.productVariantId.length > 128 ||
        !Number.isInteger(i.quantity) ||
        i.quantity < 1 ||
        i.quantity > maxUnits,
    ) ||
    request.shippingQuoteId !== context.choice.quoteId ||
    request.shippingServiceId !== context.choice.serviceId ||
    (action.kind === 'reserve' &&
      (!action.key.trim() || action.key.length > 128))
  )
    return invalid()
  if (
    Date.now() >= context.deadline &&
    !(action.kind === 'reserve' && action.recovery)
  )
    throw new Conflict('Shipping quote expired. Check delivery again.')
  signal.throwIfAborted()
  const { status, body } = await source(request, action, signal)
  signal.throwIfAborted()
  // Only review is read-only. An uncertain reservation must retain its key.
  if (
    action.kind === 'review' &&
    status === 400 &&
    object(body) &&
    body.success === false
  ) {
    const fields = Array.isArray(body.errors)
      ? body.errors.map(issue => (object(issue) ? issue.field : null))
      : []
    if (fields.includes('addressLine1') || fields.includes('addressLine2'))
      throw new ReviewError(
        'The store API needs an update for detailed addresses. Please try again later.',
      )
    throw new ReviewError(
      fields.includes('customerMobile')
        ? 'Check your 10-digit mobile number.'
        : 'Check the name, address and delivery PIN before reviewing again.',
    )
  }
  if (action.kind === 'review' && status === 429)
    throw new ReviewError('Too many requests. Wait before retrying checkout.')
  if (status === 409) {
    const code = object(body) ? body.code : null
    if (
      action.kind === 'reserve' &&
      (!object(body) ||
        body.success !== false ||
        typeof code !== 'string' ||
        ![
          'QUOTE',
          'PRICE',
          'STOCK',
          'CHECKOUT_NOT_PENDING',
          'IDEMPOTENCY_KEY_CONFLICT',
        ].includes(code))
    )
      return invalid()
    throw new Conflict(
      code === 'STOCK'
        ? 'Stock changed. Refresh your bag.'
        : code === 'PRICE'
          ? 'Prices changed. Refresh your bag.'
          : code === 'QUOTE'
            ? 'Shipping changed or expired. Check delivery again.'
            : 'Bag details changed. Refresh your bag.',
    )
  }
  if (!object(body) || body.success !== true || !object(body.data))
    return invalid()
  const data = body.data
  const review = decodeReview(data, request, context)
  const serverTime = timestamp(data.serverTime)
  if (action.kind === 'review') {
    if (status !== 200) return invalid()
    if (Date.now() >= context.deadline)
      throw new Conflict('Shipping quote expired. Check delivery again.')
    return { review, reservation: null }
  }
  if ((status !== 200 && status !== 201) || data.status !== 'PENDING_PAYMENT')
    return invalid()
  if (
    review.totalPaise !== action.review.totalPaise ||
    review.taxPaise !== action.review.taxPaise ||
    review.subtotalPaise !== action.review.subtotalPaise
  )
    throw new Conflict('Total changed. Review your bag again.')
  const expiresAt = timestamp(data.reservationExpiresAt)
  const remaining = expiresAt - serverTime
  if (remaining > holdMs) return invalid()

  let paymentToken: string | undefined
  let paymentTokenExpiresAt: number | undefined

  if (
    data.paymentToken !== undefined ||
    data.paymentTokenExpiresAt !== undefined
  ) {
    paymentToken = text(data.paymentToken)
    paymentTokenExpiresAt = timestamp(data.paymentTokenExpiresAt)

    if (
      !/^\d{13}\.[\w-]{43}$/.test(paymentToken) ||
      Number(paymentToken.split('.')[0]) !== paymentTokenExpiresAt ||
      paymentTokenExpiresAt <= serverTime
    )
      return invalid()
  }
  return {
    review: {
      ...review,
      ...(action.review.productGstRateBps === 500
        ? { productGstRateBps: 500 as const }
        : {}),
    },
    reservation: {
      orderId: text(data.orderId),
      orderNumber: text(data.orderNumber),
      amountPaise: review.totalPaise,
      currency: 'INR' as const,
      serverTime,
      expiresAt,
      remaining,
      ...(paymentToken !== undefined && paymentTokenExpiresAt !== undefined
        ? { paymentToken, paymentTokenExpiresAt }
        : {}),
    },
  }
}

export function apiCheckout(origin: string): CheckoutSource {
  const base = new URL(origin)
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.pathname !== '/' ||
    base.search ||
    base.hash
  ) {
    throw new Error('Invalid checkout API origin')
  }

  return async (body, action, signal) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }

    if (action.kind === 'reserve') {
      headers['Idempotency-Key'] = action.key
    }

    const response = await fetch(
      new URL(
        action.kind === 'review' ? '/api/checkout/review' : '/api/checkout',
        base,
      ),
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      },
    )

    return {
      status: response.status,
      body: await response.json(),
    }
  }
}
