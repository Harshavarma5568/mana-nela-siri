import { expect, it, vi } from 'vitest'
import {
  initiate,
  verify,
  methods,
  type PaymentSource,
  type Reservation,
} from './payment'
import { paymentMock } from './paymentMock'
import { holdMs } from './checkout'
const now = Date.now()
const iso = (time: number) => new Date(time).toISOString()
const order: Reservation = {
  orderId: 'id',
  orderNumber: 'TEST',
  amountPaise: 12345,
  currency: 'INR',
  serverTime: now,
  remaining: holdMs,
  expiresAt: now + holdMs,
  until: now + holdMs,
}
const data = {
  orderId: 'id',
  orderNumber: 'TEST',
  gatewayOrderId: 'gateway',
  amountPaise: 12345,
  currency: 'INR',
  serverTime: iso(now),
  reservationExpiresAt: iso(order.expiresAt),
  expiresAt: iso(order.expiresAt),
  paymentStatus: 'PENDING',
  orderStatus: 'PENDING_PAYMENT',
  reconciliationStatus: 'CLEAR',
  method: 'upi',
  reference: 'preview',
}
const captured = {
  paymentStatus: 'CAPTURED',
  orderStatus: 'CONFIRMED',
  gatewayPaymentId: 'payment',
  capturedAt: iso(now),
}
const signal = new AbortController().signal
function fixture(patch: Record<string, unknown> = {}): PaymentSource {
  const read = async () => ({ success: true, data: { ...data, ...patch } })
  return { initiate: read, status: read }
}
const start = (source = fixture()) =>
  initiate(source, order, 'upi', 'same-key', signal)
const check = async (patch: Record<string, unknown>) =>
  verify(fixture(patch), order, await start(), signal)
it('limits methods and sends only server order identity, method and key', async () => {
  expect(Object.keys(methods)).toEqual([
    'upi',
    'card',
    'netbanking',
    'wallet',
    'qr',
    'link',
  ])
  const source = fixture()
  const spy = vi.spyOn(source, 'initiate')
  await start(source)
  expect(spy).toHaveBeenCalledWith(
    { orderId: 'id', method: 'upi', key: 'same-key' },
    signal,
  )
})
it.each([
  { orderId: 'wrong' },
  { orderNumber: 'wrong' },
  { currency: 'USD' },
  { amountPaise: 0 },
  { amountPaise: 1.1 },
  { amountPaise: 12344 },
  { amountPaise: '12345' },
  { method: 'emi' },
  { gatewayOrderId: '' },
  { reference: 'https://example.org' },
  { reservationExpiresAt: iso(now + 1) },
  { expiresAt: iso(now) },
  { expiresAt: iso(order.expiresAt + 1) },
  { paymentStatus: 'CAPTURED' },
  { reconciliationStatus: 'REQUIRED' },
])('rejects unsafe initiation %#', async patch => {
  await expect(start(fixture(patch))).rejects.toThrow()
})
it('blocks expired and aborted starts before invoking the source', async () => {
  const source = fixture()
  const spy = vi.spyOn(source, 'initiate')
  await expect(
    initiate(source, { ...order, until: 0 }, 'upi', 'key', signal),
  ).rejects.toThrow()
  await expect(
    initiate(source, order, 'upi', 'key', AbortSignal.abort()),
  ).rejects.toThrow()
  expect(spy).not.toHaveBeenCalled()
})
it.each([
  { amountPaise: 1 },
  { currency: 'USD' },
  { gatewayOrderId: 'other' },
  { orderId: 'other' },
  { method: 'link' },
  { gatewayPaymentId: null },
  { capturedAt: iso(now + 1) },
  { reconciliationStatus: null },
  { paymentStatus: 'PAID' },
  { serverTime: 'invalid' },
])('rejects unbound capture %#', async patch => {
  await expect(check({ ...captured, ...patch })).rejects.toThrow()
})
it('never confirms authorization or client success flags', async () => {
  expect(await check({ paymentStatus: 'AUTHORIZED', paid: true })).toBe(
    'pending',
  )
  expect(await check({ callback: 'success' })).toBe('pending')
  expect(await check(captured)).toBe('confirmed')
})
it('rejects status and capture times predating the payment session', async () => {
  const session = await start(fixture({ serverTime: iso(now + 1000) }))
  await expect(
    verify(fixture(captured), order, session, signal),
  ).rejects.toThrow()
  await expect(
    verify(
      fixture({ ...captured, serverTime: iso(now + 2000) }),
      order,
      session,
      signal,
    ),
  ).rejects.toThrow()
})
it('routes late or disputed captures to reconciliation', async () => {
  expect(await check({ ...captured, orderStatus: 'EXPIRED' })).toBe(
    'reconciliation',
  )
  expect(await check({ ...captured, reconciliationStatus: 'REQUIRED' })).toBe(
    'reconciliation',
  )
  expect(
    await check({
      ...captured,
      serverTime: iso(order.expiresAt),
      capturedAt: iso(order.expiresAt),
    }),
  ).toBe('reconciliation')
})
it.each(['FAILED', 'CANCELLED', 'EXPIRED'])(
  'handles %s',
  async paymentStatus => {
    expect(await check({ paymentStatus })).toBe(paymentStatus.toLowerCase())
  },
)
it('replays an interrupted initiation and blocks a second obligation', async () => {
  const mock = paymentMock(order)
  mock.setScenario('interrupted')
  await expect(start(mock.source)).rejects.toThrow()
  const retry = await start(mock.source)
  expect((await start(mock.source)).gatewayOrderId).toBe(retry.gatewayOrderId)
  await expect(
    initiate(mock.source, order, 'link', 'other', signal),
  ).rejects.toThrow()
})
