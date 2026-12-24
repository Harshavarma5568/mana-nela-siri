import { expect, it } from 'vitest'
import { bagSummary, changeQuantity, canSupply } from './cart'
import { syntheticInventory } from './demoStore'
import { demoCatalogue, demoProducts } from './demoCatalogue'

const product = demoProducts[0]
const [small, medium, large] = product.variants
const one = { productId: product.id, variantId: small.id, quantity: 1 }
const two = { ...one, variantId: medium.id }
const stock = syntheticInventory()

it('returns zero for an empty cart', () => {
  expect(bagSummary([], stock)).toMatchObject({
    subtotalPaise: 0,
    ready: false,
  })
})

it('sums independent pack prices in whole paise', () => {
  const prices = {
    ...stock,
    [small.id]: { stock: 5, pricePaise: 101 },
    [medium.id]: { stock: 3, pricePaise: 205 },
  }
  expect(
    bagSummary(
      [
        { ...one, quantity: 3 },
        { ...two, quantity: 2 },
      ],
      prices,
    ).subtotalPaise,
  ).toBe(713)
})

it('rejects mismatched product IDs and unknown variants without changing valid lines', () => {
  const cart = [one]
  expect(
    changeQuantity(cart, { ...one, productId: 'missing' }, stock),
  ).toBeNull()
  expect(
    changeQuantity(cart, { ...one, variantId: 'missing' }, stock),
  ).toBeNull()
  expect(cart).toEqual([one])
})

it('keeps sizes separate, updates a single line and removes zero quantities', () => {
  const both = changeQuantity([one], two, stock)!
  expect(both).toEqual([one, two])
  const more = changeQuantity(both, { ...one, quantity: 2 }, stock)!
  expect(more).toEqual([{ ...one, quantity: 2 }, two])
  expect(changeQuantity(more, one, stock)).toEqual(both)
  expect(changeQuantity(both, { ...one, quantity: 0 }, stock)).toEqual([two])
})

it.each([-1, 0.5, NaN, Infinity, 101])(
  'rejects invalid quantities %s',
  quantity => {
    expect(changeQuantity([], { ...one, quantity }, stock)).toBeNull()
  },
)

it('blocks unavailable items but allows reducing or removing stale quantities', () => {
  const soldOut = { ...stock, [small.id]: { ...stock[small.id], stock: 0 } }
  expect(canSupply(one, soldOut)).toBe(false)
  expect(changeQuantity([], one, soldOut)).toBeNull()
  expect(bagSummary([one], soldOut).ready).toBe(false)
  expect(changeQuantity([{ ...one, quantity: 2 }], one, soldOut)).toEqual([one])
  expect(changeQuantity([one], { ...one, quantity: 0 }, soldOut)).toEqual([])
})

it('never treats shipping as free at any subtotal', () => {
  for (const pricePaise of [99999, 100000, 100001, large.pricePaise]) {
    expect(
      bagSummary([one], { ...stock, [small.id]: { pricePaise, stock: 1 } }),
    ).toMatchObject({
      subtotalPaise: pricePaise,
      shippingPaise: null,
      totalPaise: null,
    })
  }
})

it('keeps synthetic inventory separate and refuses foreign API identifiers', () => {
  expect(demoCatalogue.findVariant(one.variantId)?.stockQuantity).toBeNull()
  expect(stock[one.variantId].stock).toBe(100)
  expect(
    changeQuantity(
      [],
      { productId: 'api', variantId: 'api-v', quantity: 1 },
      stock,
    ),
  ).toBeNull()
})
