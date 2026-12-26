import { expect, it } from 'vitest'
import { createCatalogue, loadApiCatalogue } from './catalogue'
import { demoCatalogue } from './demoCatalogue'

const products = demoCatalogue.products
const variants = products.flatMap(product => product.variants)
const product = products[0]
const variant = variants[0]

it('lists five oils with independent 1L, 2L and 5L demo prices', () => {
  expect(
    products.map(p => [p.name, ...p.variants.map(v => v.pricePaise)]),
  ).toEqual([
    ['Sunflower Oil', 32000, 64000, 160000],
    ['Groundnut Oil', 35000, 70000, 175000],
    ['Kusuma Oil', 40000, 80000, 200000],
    ['Coconut Oil', 45000, 90000, 225000],
    ['Sesame Oil', 42000, 84000, 210000],
  ])
  for (const p of products)
    expect(p.variants.map(v => v.packLabel)).toEqual(['1L', '2L', '5L'])
})

it('looks up all unique IDs and leaves missing IDs unresolved', () => {
  expect(new Set(products.map(p => p.id)).size).toBe(5)
  expect(new Set(variants.map(v => v.id)).size).toBe(15)
  for (const p of products) expect(demoCatalogue.findProduct(p.id)).toBe(p)
  for (const v of variants) expect(demoCatalogue.findVariant(v.id)).toBe(v)
  expect(demoCatalogue.findProduct('missing')).toBeUndefined()
  expect(demoCatalogue.findVariant('missing')).toBeUndefined()
})

it('keeps unconfirmed weights, stock and availability unknown', () => {
  for (const v of variants)
    expect(v).toMatchObject({
      packedWeightGrams: null,
      stockQuantity: null,
      available: null,
    })
})

it.each([-1, 0.1, NaN, Infinity, 2 ** 53])(
  'rejects invalid numeric input %s',
  value => {
    for (const field of ['pricePaise', 'stockQuantity', 'packedWeightGrams']) {
      expect(() =>
        createCatalogue('demo', [
          { ...product, variants: [{ ...variant, [field]: value }] },
        ]),
      ).toThrow(RangeError)
    }
  },
)

it('rejects zero prices', () => {
  expect(() =>
    createCatalogue('demo', [
      { ...product, variants: [{ ...variant, pricePaise: 0 }] },
    ]),
  ).toThrow('price')
})

it('preserves API prices and zero stock without importing demo values', async () => {
  const api = await loadApiCatalogue(async () => [
    {
      id: 'p',
      name: 'Test',
      slug: 'test',
      images: [],
      description: null,
      sortOrder: 0,
      variants: [
        {
          id: 'v',
          sku: 'TEST',
          packLabel: '2L',
          pricePaise: 12345,
          stockQuantity: 0,
          compareAtPricePaise: null,
        },
      ],
    },
  ])
  expect(api.source).toBe('api')
  expect(demoCatalogue.source).toBe('demo')
  expect(api.findVariant('v')).toMatchObject({
    pricePaise: 12345,
    available: false,
    packedWeightGrams: null,
  })
  expect(api.findProduct(product.id)).toBeUndefined()
})

it('propagates API failures and respects empty results', async () => {
  const error = new Error('Offline')
  await expect(loadApiCatalogue(() => Promise.reject(error))).rejects.toBe(
    error,
  )
  expect((await loadApiCatalogue(async () => [])).products).toEqual([])
})

it('indexes 40 records across categories without requiring liquid capacities', () => {
  const records = Array.from({ length: 40 }, (_, index) => ({
    ...product,
    id: 'fixture-' + index,
    category: index % 2 ? { id: 'other', name: 'Other' } : product.category,
    variants: product.variants.map(v => ({
      ...v,
      id: v.id + '-' + index,
      capacityMl: index % 2 ? null : v.capacityMl,
    })),
  }))
  const catalogue = createCatalogue('demo', records)
  for (const record of records) {
    expect(catalogue.findProduct(record.id)?.category).toEqual(record.category)
    for (const pack of record.variants)
      expect(catalogue.findVariant(pack.id)).toBe(pack)
  }
})
