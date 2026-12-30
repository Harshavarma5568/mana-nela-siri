import { expect, it } from 'vitest'
import { decodeShared, sharedUrl } from './sharedPayment'

const token = 'sp1.payload.' + 'a'.repeat(43)
it('keeps share scope in the fragment and never permits other origins', () => {
  const url = new URL(
    sharedUrl('https://example.test', '/mana-nela-siri/', token),
  )
  expect(url.search).toBe('?pay')
  expect(url.hash).toBe('#' + token)
  expect(url.pathname).toBe('/mana-nela-siri/')
  expect(() =>
    sharedUrl('https://example.test', 'https://other.test/', token),
  ).toThrow()
  expect(() => sharedUrl('http://example.test', '/', token)).toThrow()
})
it('accepts only scoped checkout data and a bounded expiry', () => {
  const d = {
    status: 'ready',
    amountPaise: 85000,
    currency: 'INR',
    keyId: 'rzp_test_12345678901234',
    gatewayOrderId: 'order_123',
    allowedMethods: ['upi', 'card'],
    remainingMs: 200000,
  }
  const now = Date.now()
  const decode = (data: unknown) => decodeShared({ success: true, data }, now)
  expect(decode(d)).toMatchObject({
    status: 'ready',
    amountPaise: 85000,
    until: now + 200000,
  })
  for (const change of [
    { amountPaise: 0 },
    { remainingMs: 300001 },
    { allowedMethods: ['emi'] },
    { allowedMethods: ['upi', 'upi'] },
  ])
    expect(() => decode({ ...d, ...change })).toThrow()
  expect(decode({ status: 'confirmed' })).toEqual({ status: 'confirmed' })
})
