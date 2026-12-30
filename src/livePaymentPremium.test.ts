import { describe, expect, it } from 'vitest'
import { checkoutMethods, checkoutOptions } from './LivePayment'
import type { LiveMethod, LiveSession } from './paymentApi'
import type { Reservation } from './payment'

describe('premium live payment', () => {
  const methods: LiveMethod[] = ['upi', 'card', 'netbanking']
  it('allows all configured methods on desktop when QR is opted in', () => {
    expect(checkoutMethods(methods, 'Windows desktop', true)).toEqual(methods)
    expect(checkoutMethods(['card'], 'Windows desktop', true)).toEqual(['card'])
    expect(checkoutMethods([], 'Windows desktop', true)).toEqual([])
    expect(checkoutMethods(methods, 'Windows desktop')).toEqual([
      'card',
      'netbanking',
    ])
  })
  it('uses only documented non-collect UPI flows without changing order binding', () => {
    const order = { amountPaise: 96000, currency: 'INR' } as Reservation
    const session = {
      method: 'upi',
      keyId: 'rzp_test_fixture',
      gatewayOrderId: 'order_fixture',
      until: Date.now() + 300000,
    } as LiveSession
    const options = checkoutOptions(
      order,
      session,
      () => {},
      () => {},
      true,
    )
    expect(options.config.display.blocks.selected.instruments).toEqual([
      { method: 'upi', flows: ['intent', 'qr'] },
    ])
    expect(options.order_id).toBe(session.gatewayOrderId)
    expect(options.amount).toBe(order.amountPaise)
    expect(options.retry.enabled).toBe(false)
    const card = checkoutOptions(
      order,
      { ...session, method: 'card' },
      () => {},
      () => {},
      true,
    )
    expect(card.config.display.blocks.selected.instruments).toEqual([
      { method: 'card' },
    ])
  })
})
