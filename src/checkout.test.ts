import { expect, it, vi } from 'vitest'
import {
  apiCheckout,
  checkout,
  Conflict,
  guestErrors,
  holdMs,
  type CheckoutContext,
  type CheckoutRequest,
  type CheckoutSource,
} from './checkout'
import { mockCheckout } from './checkoutMock'
const request: CheckoutRequest = {
  customerName: 'Test Guest',
  customerMobile: '6999999999',
  house: '12',
  street: 'Test Street',
  locality: 'Test Village',
  city: 'Test Town',
  state: 'Test State',
  pincode: '500070',
  items: [{ productVariantId: 'v', quantity: 2 }],
  shippingQuoteId: 'mock-standard',
  shippingServiceId: 'standard',
}
const context: CheckoutContext = {
  origin: 'https://fixture.invalid',
  prices: [123],
  choice: {
    available: true,
    serviceId: 'standard',
    quoteId: 'mock-standard',
    shippingFeePaise: 1234,
    expiresAt: Date.now() + 60000,
  },
  deadline: Date.now() + 60000,
}
const item = {
  productVariantId: 'v',
  productName: 'Fixture',
  sku: 'Test',
  variantLabel: 'Pack',
  quantity: 2,
  unitPricePaise: 123,
  lineTotalPaise: 246,
}
const data = {
  items: [item],
  currency: 'INR',
  shippingQuoteId: request.shippingQuoteId,
  shippingServiceId: 'standard',
  subtotalPaise: 246,
  taxPaise: 1,
  shippingFeePaise: 1234,
  totalPaise: 1481,
  serverTime: '2026-12-25T00:00:00Z',
}
const signal = new AbortController().signal
const source =
  (patch: Record<string, unknown> = {}, status = 200): CheckoutSource =>
  async () => ({ status, body: { success: true, data: { ...data, ...patch } } })
const review = async (patch = {}) =>
  checkout(source(patch), request, context, { kind: 'review' }, signal)
it('validates guest fields and accepts Indian scripts', () => {
  expect(guestErrors({ ...request, customerName: 'అనిల్ కుమార్' })).toEqual({})
  expect(
    Object.keys(
      guestErrors({
        ...request,
        customerName: 'A',
        customerMobile: '0123456789',
        house: '    ',
        street: request.city,
        landmark: 'x'.repeat(121),
        locality: 'x'.repeat(201),
      }),
    ),
  ).toHaveLength(6)
})
it.each(['5000000000', '900000000', '90000000000', '90000 0000'])(
  'rejects invalid mobile %s',
  customerMobile =>
    expect(
      guestErrors({ ...request, customerMobile }).customerMobile,
    ).toBeTruthy(),
)
it.each(['house', 'street', 'locality', 'city', 'state'] as const)(
  'requires %s',
  field => {
    expect(guestErrors({ ...request, [field]: '   ' })[field]).toBeTruthy()
  },
)
it.each([
  { currency: 'USD' },
  { shippingFeePaise: 0 },
  { totalPaise: 1481.5 },
  { taxPaise: -1 },
  { totalPaise: 0 },
  { shippingQuoteId: 'other' },
  { subtotalPaise: 123 },
  { items: [] },
  { items: [null] },
  { items: [{ ...item, quantity: 1 }] },
  { items: [{ ...item, productVariantId: 'other' }] },
  { items: [{ ...item, lineTotalPaise: 123 }] },
  { items: [{ ...item, unitPricePaise: 124 }] },
])('rejects invalid or changed review %#', async patch => {
  await expect(review(patch)).rejects.toThrow()
})
it('accepts zero shipping when the selected quote and total agree', async () => {
  const result = await checkout(
    source({ shippingFeePaise: 0, totalPaise: 247 }),
    request,
    { ...context, choice: { ...context.choice, shippingFeePaise: 0 } },
    { kind: 'review' },
    signal,
  )
  expect(result.review.totalPaise).toBe(247)
})
it('checks server hold bounds and accepts shorter pending replays', async () => {
  const action = {
    kind: 'reserve' as const,
    key: 'key',
    review: (await review()).review,
  }
  const reserve = (expiry: string) =>
    checkout(
      source({
        orderNumber: 'TEST',
        orderId: 'id',
        status: 'PENDING_PAYMENT',
        reservationExpiresAt: expiry,
      }),
      request,
      context,
      action,
      signal,
    )
  expect((await reserve('2026-12-25T00:05:00Z')).reservation?.remaining).toBe(
    holdMs,
  )
  expect((await reserve('2026-12-25T00:00:05Z')).reservation?.remaining).toBe(
    5000,
  )
  await expect(reserve('2026-12-25T00:05:01Z')).rejects.toThrow()
})
it('blocks expired quotes before calling the source', async () => {
  const read = vi.fn(source())
  await expect(
    checkout(
      read,
      request,
      { ...context, deadline: 0 },
      { kind: 'review' },
      signal,
    ),
  ).rejects.toThrow(Conflict)
  expect(read).not.toHaveBeenCalled()
})
it('rechecks inventory and replays the same mock reservation without a second creation', async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      success: true,
      data: [
        {
          id: 'p',
          slug: 'test',
          description: null,
          name: 'Fixture',
          sortOrder: 0,
          images: [],
          variants: [
            {
              id: 'v',
              sku: 'Test',
              packLabel: 'Pack',
              pricePaise: 123,
              stockQuantity: 2,
              compareAtPricePaise: null,
            },
          ],
        },
      ],
    }),
  )
  vi.stubGlobal('fetch', fetcher)
  try {
    const submit = mockCheckout(context)
    const result = await checkout(
      submit,
      request,
      context,
      { kind: 'review' },
      signal,
    )
    const action = {
      kind: 'reserve' as const,
      key: 'attempt',
      review: result.review,
    }
    const first = await checkout(submit, request, context, action, signal)
    const retry = await checkout(submit, request, context, action, signal)
    expect(retry.reservation?.orderId).toBe(first.reservation?.orderId)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenCalledWith(
      context.origin + '/api/products',
      expect.objectContaining({ credentials: 'omit' }),
    )
  } finally {
    vi.unstubAllGlobals()
  }
})

it('posts review without a key and recovers the same reservation after quote expiry', async () => {
  const api = apiCheckout(context.origin)
  const paymentTokenExpiresAt = '2026-12-26T00:05:00Z'
  const paymentToken = Date.parse(paymentTokenExpiresAt) + '.' + 'a'.repeat(43)
  const reserved = {
    ...data,
    orderId: 'id',
    orderNumber: 'TEST',
    status: 'PENDING_PAYMENT',
    reservationExpiresAt: '2026-12-25T00:05:00Z',
    paymentToken,
    paymentTokenExpiresAt,
  }
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ success: true, data }))
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(Response.json({ success: true, data: reserved }))
  vi.stubGlobal('fetch', fetcher)
  try {
    const result = await checkout(
      api,
      request,
      context,
      { kind: 'review' },
      signal,
    )
    const action = {
      kind: 'reserve' as const,
      key: 'same-key',
      review: result.review,
    }
    await expect(
      checkout(api, request, context, action, signal),
    ).rejects.toThrow()
    const retry = await checkout(
      api,
      request,
      { ...context, deadline: 0 },
      { ...action, recovery: true },
      signal,
    )
    expect(retry.reservation?.paymentToken).toBe(paymentToken)
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal,
    }
    expect(fetcher.mock.calls[0]).toEqual([
      new URL('/api/checkout/review', context.origin),
      options,
    ])
    for (const args of fetcher.mock.calls.slice(1))
      expect(args).toEqual([
        new URL('/api/checkout', context.origin),
        {
          ...options,
          headers: { ...options.headers, 'Idempotency-Key': action.key },
        },
      ])
    for (const response of [
      Response.json({ success: true, data: reserved }, { status: 500 }),
      new Response('bad'),
      ...[
        { paymentToken: 'bad' },
        { paymentTokenExpiresAt: data.serverTime },
        { paymentToken: undefined },
      ].map(patch =>
        Response.json({ success: true, data: { ...reserved, ...patch } }),
      ),
    ]) {
      fetcher.mockResolvedValueOnce(response)
      await expect(
        checkout(api, request, context, action, signal),
      ).rejects.toThrow()
    }
    await expect(
      checkout(api, request, context, action, AbortSignal.abort()),
    ).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(8)
    expect(() => apiCheckout('https://guest@fixture.invalid')).toThrow()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('identifies a legacy address contract without exposing server details', async () => {
  const legacy = async () => ({
    status: 400,
    body: {
      success: false,
      errors: [{ field: 'addressLine1', message: 'private' }],
    },
  })
  await expect(
    checkout(legacy, request, context, { kind: 'review' }, signal),
  ).rejects.toThrow(/API needs an update/)
})

it('validates the server GST amount and preserves the reviewed rate on reservation', async () => {
  const patch = { productGstRateBps: 500, taxPaise: 12, totalPaise: 1492 }
  const checked = (await review(patch)).review
  expect(checked.productGstRateBps).toBe(500)
  await expect(
    review({ ...patch, taxPaise: 11, totalPaise: 1491 }),
  ).rejects.toThrow()
  const reserved = await checkout(
    source({
      taxPaise: 12,
      totalPaise: 1492,
      orderNumber: 'TEST',
      orderId: 'id',
      status: 'PENDING_PAYMENT',
      reservationExpiresAt: '2026-12-25T00:05:00Z',
    }),
    request,
    context,
    { kind: 'reserve', key: 'gst', review: checked },
    signal,
  )
  expect(reserved.reservation?.amountPaise).toBe(1492)
  expect(reserved.review.productGstRateBps).toBe(500)
})
