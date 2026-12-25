import { expect, it } from 'vitest'
import { decodeCart, reviewCart, maxUnits } from './apiCart'
import { loadApiCatalogue } from './catalogue'

const line = {
  productVariantId: 'real-id',
  quantity: 2,
  previousPricePaise: 120,
}
const products = async (stockQuantity: number, pricePaise = 123) =>
  (
    await loadApiCatalogue(async () => [
      {
        id: 'p',
        slug: 'fixture',
        name: 'Fixture',
        description: null,
        sortOrder: 0,
        images: [],
        variants: [
          {
            id: 'real-id',
            sku: 'sku',
            packLabel: 'Test',
            stockQuantity,
            pricePaise,
            compareAtPricePaise: null,
          },
        ],
      },
    ])
  ).products

it('restores only valid unique lines within order limits', () => {
  expect(decodeCart(null)).toEqual([])
  expect(decodeCart(JSON.stringify([line]))).toEqual([line])
  for (const invalid of [
    [line, line],
    null,
    {},
    [null],
    ...[0, 1.1, -1, maxUnits + 1].map(quantity => [{ ...line, quantity }]),
    [{ ...line, previousPricePaise: 0 }],
    [{ ...line, productVariantId: ' ' }],
    Array.from({ length: 21 }, (_, i) => ({
      ...line,
      productVariantId: String(i),
    })),
  ]) {
    expect(() => decodeCart(JSON.stringify(invalid))).toThrow()
  }
})
it('uses current paise and keeps stock independent of the order limit', async () => {
  const result = reviewCart([line], await products(500))
  expect(result.subtotalPaise).toBe(246)
  expect(result.rows[0].stock).toBe(500)
  expect(result.rows[0].line.previousPricePaise).toBe(120)
})
it('retains missing and short lines but excludes them from subtotal', async () => {
  for (const items of [[], await products(0), await products(1)]) {
    const result = reviewCart([line], items)
    expect(result.rows[0].amount).toBeNull()
    expect(result.subtotalPaise).toBe(0)
  }
})
it('does not expose an unsafe subtotal', async () => {
  expect(
    reviewCart([line], await products(2, Number.MAX_SAFE_INTEGER))
      .subtotalPaise,
  ).toBeNull()
})
