import { afterEach, expect, it, vi } from 'vitest'
import { livePayment } from './paymentApi'
import { checkoutOptions, checkoutMethods, gatewayEvents } from './LivePayment'
const now = Date.now()
const iso = (n: number) => new Date(n).toISOString()
const expiresAt = now + 300000
const end = expiresAt + 86400000
const order = {
  orderId: 'o',
  orderNumber: 'TEST',
  currency: 'INR' as const,
  amountPaise: 12345,
  serverTime: now,
  remaining: 300000,
  expiresAt,
  until: expiresAt,
  paymentToken: end + '.' + 'a'.repeat(43),
  paymentTokenExpiresAt: end,
}
const capabilities = {
  upi: true,
  card: false,
  netbanking: false,
  qr: false,
  wallet: false,
  emi: false,
  cod: false,
  link: false,
}
const data = {
  orderId: 'o',
  orderNumber: 'TEST',
  currency: 'INR',
  amountPaise: 12345,
  serverTime: iso(now),
  expiresAt: iso(expiresAt),
  reservationExpiresAt: iso(expiresAt),
  method: 'upi',
  reference: 'p1_upi_' + 'a'.repeat(24),
  gatewayOrderId: 'order_1',
  paymentStatus: 'PENDING',
  orderStatus: 'PENDING_PAYMENT',
  reconciliationStatus: 'CLEAR',
}
const start = { ...data, keyId: 'rzp_test_12345678901234' }
const captured = {
  ...data,
  paymentStatus: 'CAPTURED',
  orderStatus: 'CONFIRMED',
  gatewayPaymentId: 'pay_1',
  capturedAt: iso(now),
}
const callback = {
  razorpay_payment_id: 'pay_1',
  razorpay_order_id: 'order_1',
  razorpay_signature: 'a'.repeat(64),
}
const origin = 'https://fixture.invalid'
const signal = new AbortController().signal
function setup() {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const respond = (data: unknown) =>
    fetcher.mockResolvedValueOnce(Response.json({ success: true, data }))
  const api = livePayment(origin, order)
  async function begin() {
    respond(capabilities)
    expect(await api.capabilities(signal)).toEqual(['upi'])
    respond(start)
    return api.start('upi', signal)
  }
  return { api, fetcher, respond, begin }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('limits Checkout to the selected method and submits only signed fields for verification', async () => {
  const { begin, api, respond, fetcher } = setup()
  const session = await begin()
  const handler = vi.fn()
  const options = checkoutOptions(order, session, handler, vi.fn())
  expect(options).toMatchObject({
    order_id: 'order_1',
    key: start.keyId,
    amount: 12345,
    currency: 'INR',
    retry: { enabled: false },
    config: {
      display: {
        blocks: { selected: { instruments: [{ method: 'upi' }] } },
        preferences: { show_default_blocks: false },
      },
    },
  })
  expect(JSON.stringify(options)).not.toContain(order.paymentToken)
  options.handler({ ...callback, extra: 'ignore' })
  respond(data)
  expect(await api.check(session, signal, handler.mock.calls[0][0])).toBe(
    'pending',
  )
  respond(captured)
  expect(await api.check(session, signal)).toBe('confirmed')
  expect(fetcher.mock.calls.map(([url]) => url.href)).toEqual(
    ['capabilities', 'initiate', 'verify', 'status'].map(
      p => origin + '/api/payments/' + p,
    ),
  )
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'GET', headers: {} })
  for (const [, options] of fetcher.mock.calls.slice(1))
    expect(options).toMatchObject({
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + order.paymentToken,
        'Content-Type': 'application/json',
      },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    })
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({
    orderId: 'o',
    razorpayPaymentId: 'pay_1',
    razorpayOrderId: 'order_1',
    razorpaySignature: callback.razorpay_signature,
  })
  expect(JSON.parse(fetcher.mock.calls[3][1].body)).toEqual({
    orderId: 'o',
    gatewayOrderId: 'order_1',
  })
})
it('reuses one initiation key across transport failures and refuses method switches', async () => {
  const { api, fetcher, respond } = setup()
  respond({ ...capabilities, card: true })
  await api.capabilities(signal)
  fetcher.mockRejectedValueOnce(new Error('timeout'))
  await expect(api.start('upi', signal)).rejects.toThrow()
  await expect(api.start('card', signal)).rejects.toThrow()
  respond(start)
  await api.start('upi', signal)
  expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[2][1].body)
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    method: 'upi',
    orderId: 'o',
    key: expect.any(String),
  })
})
it.each([
  { keyId: 'secret' },
  { gatewayOrderId: 'gateway' },
  { amountPaise: 123 },
  { currency: 'USD' },
  { reference: 'mock' },
  { method: 'card' },
  { orderId: 'other' },
  { paymentStatus: 'CAPTURED' },
])('rejects bad initiation %#', async patch => {
  const { api, respond } = setup()
  respond(capabilities)
  await api.capabilities(signal)
  respond({ ...start, ...patch })
  await expect(api.start('upi', signal)).rejects.toThrow()
})
it('fails closed on absent credentials, expired holds, unavailable methods and aborted calls', async () => {
  const { api, fetcher, respond } = setup()
  for (const patch of [
    { paymentToken: '' },
    { paymentTokenExpiresAt: end - 1 },
    { paymentToken: 'invalid' },
  ])
    await expect(
      livePayment(origin, { ...order, ...patch }).capabilities(signal),
    ).rejects.toThrow()
  await expect(api.capabilities(AbortSignal.abort())).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
  respond({ ...capabilities, upi: false })
  expect(await api.capabilities(signal)).toEqual([])
  await expect(api.start('upi', signal)).rejects.toThrow()
  respond({ ...capabilities, qr: true })
  await expect(api.capabilities(signal)).rejects.toThrow()
  respond(capabilities)
  await api.capabilities(signal)
  vi.spyOn(Date, 'now').mockReturnValue(expiresAt)
  await expect(api.start('upi', signal)).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(3)
})
it('rejects mismatched callbacks and inconsistent captured responses', async () => {
  const { begin, api, fetcher, respond } = setup()
  const session = await begin()
  for (const patch of [
    { razorpay_order_id: 'order_2' },
    { razorpay_payment_id: 'bad' },
    { razorpay_signature: 'bad' },
  ])
    await expect(
      api.check(session, signal, { ...callback, ...patch }),
    ).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(2)
  for (const patch of [
    { reference: 'other' },
    { gatewayPaymentId: 'pay_2' },
    { orderStatus: 'PENDING_PAYMENT' },
    { capturedAt: iso(expiresAt) },
    { reconciliationStatus: null },
  ]) {
    respond({ ...captured, ...patch })
    await expect(api.check(session, signal, callback)).rejects.toThrow()
  }
  respond(captured)
  expect(await api.check(session, signal, callback)).toBe('confirmed')
})
it('distinguishes terminal, pending and reconciliation results including HTTP errors', async () => {
  const { begin, api, fetcher, respond } = setup()
  const session = await begin()
  for (const status of ['CANCELLED', 'FAILED', 'PENDING']) {
    respond({ ...data, paymentStatus: status })
    expect(await api.check(session, signal)).toBe(status.toLowerCase())
  }
  respond({
    ...data,
    serverTime: iso(expiresAt),
    paymentStatus: 'EXPIRED',
    orderStatus: 'EXPIRED',
  })
  expect(await api.check(session, signal)).toBe('expired')
  respond({ ...captured, reconciliationStatus: 'REQUIRED' })
  expect(await api.check(session, signal)).toBe('reconciliation')
  for (const [code, state] of Object.entries({
    PAYMENT_NOT_CAPTURED: 'pending',
    RECONCILIATION_REQUIRED: 'reconciliation',
    ACCESS_DENIED: 'unavailable',
    VERIFICATION_REJECTED: 'failed',
  })) {
    fetcher.mockResolvedValueOnce(
      Response.json({ success: false, code }, { status: 409 }),
    )
    await expect(api.check(session, signal, callback)).rejects.toMatchObject({
      state,
    })
  }
  fetcher.mockResolvedValueOnce(
    Response.json({ success: true, data: captured }, { status: 500 }),
  )
  await expect(api.check(session, signal)).rejects.toThrow()
})
it('propagates a timeout even if the response arrives late', async () => {
  const { api, fetcher } = setup()
  const controller = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal)
  fetcher.mockImplementationOnce(async () => {
    controller.abort()
    return Response.json({ success: true, data: capabilities })
  })
  await expect(api.capabilities(signal)).rejects.toThrow()
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true)
})

it('avoids desktop UPI QR and filters unavailable mobile methods', () => {
  expect(checkoutMethods(['upi', 'card', 'netbanking'], 'Windows')).toEqual([
    'card',
    'netbanking',
  ])
  expect(checkoutMethods(['upi'], 'Android 14 Mobile')).toEqual(['upi'])
  expect(checkoutMethods(['card'], 'iPhone')).toEqual(['card'])
  expect(checkoutMethods(['upi'], 'Windows')).toEqual([])
})
it('routes a gateway callback only once and ignores subsequent dismissal', () => {
  const verify = vi.fn()
  const close = vi.fn()
  const events = gatewayEvents(verify, close)
  events.success(callback)
  events.success(callback)
  events.dismiss()
  expect(verify).toHaveBeenCalledExactlyOnceWith(callback)
  expect(close).not.toHaveBeenCalled()
})
it.each([true, false])(
  'distinguishes gateway failure and cancellation (%s)',
  failed => {
    const verify = vi.fn()
    const close = vi.fn()
    const events = gatewayEvents(verify, close)
    if (failed) events.failure()
    events.dismiss()
    events.success(callback)
    expect(close).toHaveBeenCalledExactlyOnceWith(
      failed ? 'failed' : 'cancelled',
    )
    expect(verify).not.toHaveBeenCalled()
  },
)

// Unified Razorpay: one server obligation, gateway-owned method selection.
it('opens all server-approved instruments together and verifies the same session', async () => {
  const { api, respond, fetcher } = setup()
  const allowed = ['upi', 'card', 'netbanking']
  const unified = {
    ...start,
    method: 'checkout',
    allowedMethods: allowed,
    reference: 'p2_7_' + 'a'.repeat(24),
  }
  respond({ ...capabilities, card: true, netbanking: true })
  await api.capabilities(signal)
  respond(unified)
  const session = await api.start('checkout', signal)
  const options = checkoutOptions(order, session, vi.fn(), vi.fn(), true)
  expect(options.config.display.blocks.selected.instruments).toEqual([
    { method: 'upi', flows: ['intent', 'qr'] },
    { method: 'card' },
    { method: 'netbanking' },
  ])
  expect(options.config.display.preferences.show_default_blocks).toBe(false)
  expect(options.order_id).toBe(unified.gatewayOrderId)
  expect(JSON.parse(fetcher.mock.calls[1][1].body).method).toBe('checkout')
  await expect(api.start('card', signal)).rejects.toThrow()
  respond({ ...unified, allowedMethods: ['upi', 'card'] })
  await expect(api.check(session, signal)).rejects.toThrow()
  respond({
    ...captured,
    method: 'checkout',
    reference: unified.reference,
    allowedMethods: allowed,
  })
  expect(await api.check(session, signal, callback)).toBe('confirmed')
})

it('rejects changed scope, unknown instruments and malformed unified receipt', async () => {
  const { api, respond } = setup()
  respond({ ...capabilities, card: true })
  await api.capabilities(signal)
  const unified = {
    ...start,
    method: 'checkout',
    allowedMethods: ['upi', 'card'],
    reference: 'p2_3_' + 'a'.repeat(24),
  }
  for (const patch of [
    { allowedMethods: ['upi', 'wallet'] },
    { allowedMethods: ['upi'] },
    { allowedMethods: ['upi', 'card', 'emi'] },
    { reference: 'p2_7_' + 'a'.repeat(24) },
    { reference: start.reference },
  ]) {
    respond({ ...unified, ...patch })
    await expect(api.start('checkout', signal)).rejects.toThrow()
  }
  respond(unified)
  const session = await api.start('checkout', signal)
  expect(
    checkoutOptions(order, session, vi.fn(), vi.fn(), true).config.display
      .blocks.selected.instruments,
  ).toEqual([{ method: 'upi', flows: ['intent', 'qr'] }, { method: 'card' }])
})
