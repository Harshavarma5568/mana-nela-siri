import { expect, it } from 'vitest'
import { demoCartTotalPaise } from './cart'

const products = [
  { id: 'a', pricePaise: 101 },
  { id: 'b', pricePaise: 205 },
]
const item = { productId: 'a', pack: '500 ml', quantity: 3 }

it('returns zero for an empty cart', () => {
  expect(demoCartTotalPaise([], products)).toBe(0)
})

it('sums quantities and demo pack multipliers in whole paise', () => {
  const large = { productId: 'b', pack: '1 litre', quantity: 2 }
  expect(demoCartTotalPaise([item, large], products)).toBe(1123)
})

it('skips stale product IDs without discarding valid items', () => {
  const stale = { ...item, productId: 'missing' }
  expect(demoCartTotalPaise([item, stale], products)).toBe(303)
})
