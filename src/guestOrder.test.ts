import { expect, it, vi } from 'vitest'
import {
  readGuestOrder,
  readShipment,
  stages,
  type Receipt,
  type GuestAccess,
} from './guestOrder'
import { guestOrderMock } from './guestOrderMock'
import { initiate, verify } from './payment'
import { paymentMock } from './paymentMock'
import { holdMs } from './checkout'
const now = Date.now()
const item = {
  productVariantId: 'v',
  productName: 'Fixture',
  sku: 'sku',
  variantLabel: 'Test',
  quantity: 2,
  unitPricePaise: 120,
  lineTotalPaise: 240,
}
const receipt: Receipt = {
  order: {
    orderId: 'o',
    orderNumber: 'TEST',
    amountPaise: 340,
    currency: 'INR',
    serverTime: now,
    expiresAt: now + holdMs,
    remaining: holdMs,
    until: now + holdMs,
  },
  service: 'standard',
  review: {
    items: [item],
    subtotalPaise: 240,
    totalPaise: 340,
    shippingFeePaise: 100,
    taxPaise: 0,
  },
}
const signal = new AbortController().signal
const time = new Date(now).toISOString()
function source(patch: Record<string, unknown> = {}): GuestAccess {
  const read = async () => ({
    success: true,
    data: {
      ...receipt.review,
      orderNumber: 'TEST',
      orderId: 'o',
      currency: 'INR',
      shippingServiceId: 'standard',
      paymentStatus: 'CAPTURED',
      orderStatus: 'CONFIRMED',
      reconciliationStatus: 'CLEAR',
      carrier: 'India Post',
      consignmentNumber: null,
      status: 'packing',
      updatedAt: time,
      serverTime: time,
      ...patch,
    },
  })
  return { proof: 'fixture', order: read, shipment: read }
}
it('does not issue access for an unpaid reservation or a late capture', async () => {
  const mock = paymentMock(receipt.order)
  expect(() => mock.openGuest(receipt)).toThrow()
  mock.setScenario('late')
  const session = await initiate(
    mock.source,
    receipt.order,
    'upi',
    'test',
    signal,
  )
  expect(await verify(mock.source, receipt.order, session, signal)).toBe(
    'reconciliation',
  )
  expect(() => mock.openGuest(receipt)).toThrow()
})
it('requires guest proof for both reads and isolates sessions', async () => {
  const access = guestOrderMock(receipt).access
  const spy = vi.spyOn(access, 'order')
  for (const proof of ['', guestOrderMock(receipt).access.proof]) {
    expect(await readGuestOrder({ ...access, proof }, receipt, signal)).toBe(
      'unavailable',
    )
    expect(await readShipment({ ...access, proof }, receipt, signal)).toBe(
      'unavailable',
    )
  }
  expect(spy).toHaveBeenCalledTimes(1)
  expect(await readGuestOrder(access, receipt, signal)).toBe('confirmed')
})
it('withholds confirmation while pending or reconciling', async () => {
  for (const patch of [
    { paymentStatus: 'PENDING' },
    { reconciliationStatus: 'REQUIRED' },
  ]) {
    expect(await readGuestOrder(source(patch), receipt, signal)).toBe('pending')
    expect(await readShipment(source(patch), receipt, signal)).toBe('pending')
  }
})
it.each([
  { orderId: 'other' },
  { orderNumber: 'other' },
  { paymentStatus: 'AUTHORIZED' },
  { orderStatus: 'EXPIRED' },
  { currency: 'USD' },
  { totalPaise: 0 },
  { shippingFeePaise: 0 },
  { shippingServiceId: 'express' },
  { items: [] },
  { items: [null] },
  { items: [{ ...item, quantity: 1 }] },
  { items: [{ ...item, productVariantId: 'other' }] },
])('rejects inconsistent receipt %#', async patch => {
  await expect(readGuestOrder(source(patch), receipt, signal)).rejects.toThrow()
})
it.each([
  { status: 'unknown' },
  { status: '__proto__' },
  { status: 'dispatched' },
  { status: 'delivered', consignmentNumber: 'https://example.org' },
  { carrier: 'Other' },
  { updatedAt: 'invalid' },
  { updatedAt: new Date(now + 1000).toISOString() },
  { consignmentNumber: 'TEST-1234' },
])('rejects invalid tracking %#', async patch => {
  await expect(readShipment(source(patch), receipt, signal)).rejects.toThrow()
})
it('accepts documented stages and discards untrusted URLs', async () => {
  for (const status of Object.keys(stages)) {
    const consignmentNumber = [
      'dispatched',
      'in_transit',
      'delivered',
    ].includes(status)
      ? 'MOCK-123'
      : null
    expect(
      await readShipment(
        source({
          status,
          consignmentNumber,
          trackingUrl: 'javascript:void(0)',
        }),
        receipt,
        signal,
      ),
    ).toEqual({ stage: status, updatedAt: now, consignment: consignmentNumber })
  }
})
it('rejects aborted reads', async () => {
  await expect(
    readGuestOrder(source(), receipt, AbortSignal.abort()),
  ).rejects.toThrow()
})
