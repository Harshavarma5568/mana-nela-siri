import { readCatalogue } from './catalogueApi'
import { holdMs, type CheckoutContext, type CheckoutSource } from './checkout'
import { requestQuote } from './shipping'
import { mockQuote } from './shippingMock'

// One in-memory mock per guest session. Retain only the response and retry key.
export function mockCheckout(context: CheckoutContext): CheckoutSource {
  let replay: { key: string; data: Record<string, unknown> } | undefined
  return async (request, action, signal) => {
    if (action.kind === 'reserve' && replay?.key === action.key) {
      return {
        status: 200,
        body: {
          success: true,
          data: { ...replay.data, serverTime: new Date().toISOString() },
        },
      }
    }
    const { pincode, items, shippingQuoteId, shippingServiceId } = request
    const [catalogue, quote] = await Promise.all([
      readCatalogue(context.origin, signal),
      requestQuote(mockQuote, { pincode, items }, signal),
    ])
    signal.throwIfAborted()
    const shipping = quote.options.find(o => o.serviceId === shippingServiceId)
    if (
      !shipping?.available ||
      shipping.quoteId !== shippingQuoteId ||
      shipping.shippingFeePaise !== context.choice.shippingFeePaise ||
      shipping.expiresAt <= quote.serverTime ||
      Date.now() >= context.deadline
    )
      return { status: 409, body: { code: 'QUOTE' } }
    const lines = []
    for (const { productVariantId, quantity } of items) {
      const variant = catalogue.findVariant(productVariantId)
      const product = catalogue.products.find(p =>
        p.variants.some(v => v.id === productVariantId),
      )
      if (
        !variant ||
        !product ||
        variant.available === false ||
        (variant.stockQuantity ?? 0) < quantity
      )
        return { status: 409, body: { code: 'STOCK' } }
      if (variant.pricePaise !== context.prices[lines.length])
        return { status: 409, body: { code: 'PRICE' } }
      lines.push({
        productVariantId,
        quantity,
        productName: product.name,
        variantLabel: variant.packLabel,
        sku: variant.sku,
        unitPricePaise: variant.pricePaise,
        lineTotalPaise: quantity * variant.pricePaise,
      })
    }
    const subtotalPaise = lines.reduce(
      (sum, line) => sum + line.lineTotalPaise,
      0,
    )
    const now = Date.now()
    const data = {
      items: lines,
      shippingQuoteId,
      shippingServiceId,
      currency: 'INR',
      subtotalPaise,
      shippingFeePaise: shipping.shippingFeePaise,
      taxPaise: 0,
      totalPaise: subtotalPaise + shipping.shippingFeePaise,
      serverTime: new Date(now).toISOString(),
    }
    if (action.kind === 'review')
      return { status: 200, body: { success: true, data } }
    const reservation = {
      ...data,
      status: 'PENDING_PAYMENT',
      orderId: crypto.randomUUID(),
      orderNumber: 'MOCK-' + now,
      reservationExpiresAt: new Date(now + holdMs).toISOString(),
    }
    replay = { key: action.key, data: reservation }
    return { status: 201, body: { success: true, data: reservation } }
  }
}
