import { afterEach, expect, it, vi } from 'vitest'
import {
  commerceConfig,
  ProductUnavailable,
  readCatalogue,
} from './catalogueApi'

const origin = 'https://catalogue.invalid'
const item = {
  id: 'fixture',
  name: 'Fixture',
  slug: 'test-oil',
  description: null,
  sortOrder: 0,
  images: [{ id: 'image', imageUrl: '/photo', altText: null, sortOrder: 0 }],
  variants: [
    {
      id: 'variant',
      packLabel: 'Test',
      sku: 'TEST',
      stockQuantity: 0,
      pricePaise: 123,
      compareAtPricePaise: null,
    },
  ],
}
function respond(body: unknown, status = 200) {
  const request = vi.fn(async () => Response.json(body, { status }))
  vi.stubGlobal('fetch', request)
  return request
}
afterEach(() => {
  vi.unstubAllGlobals()
})
const read = (slug?: string) =>
  readCatalogue(origin, new AbortController().signal, slug)

it('keeps modes separate and fails closed on configuration errors', () => {
  expect(commerceConfig(undefined).mode).toBe('demo')
  expect(commerceConfig('demo').mode).toBe('demo')
  expect(commerceConfig('api', origin)).toEqual({ mode: 'api', origin })
  expect(commerceConfig('api').mode).toBe('invalid')
  expect(commerceConfig('other').mode).toBe('invalid')
  expect(commerceConfig('api', origin + '/api').mode).toBe('invalid')
})

it('reads only catalogue data and resolves image paths against the API origin', async () => {
  const request = respond({ success: true, data: [item] })
  const catalogue = await read()
  expect(request).toHaveBeenCalledWith(
    origin + '/api/products',
    expect.objectContaining({ credentials: 'omit' }),
  )
  expect(catalogue.products[0].images[0].imageUrl).toBe(origin + '/photo')
  expect(catalogue.findVariant('variant')).toMatchObject({
    pricePaise: 123,
    available: false,
  })
})
it('accepts empty results and missing packs and images', async () => {
  respond({ success: true, data: [] })
  expect((await read()).products).toEqual([])
  const request = respond({
    success: true,
    data: { ...item, images: [], variants: [] },
  })
  expect((await read(item.slug)).products[0].variants).toEqual([])
  expect(request).toHaveBeenCalledWith(
    origin + '/api/products/test-oil',
    expect.anything(),
  )
})
it('rejects invalid and mismatched detail slugs and distinguishes missing products', async () => {
  const request = respond({ success: true, data: item })
  await expect(read('../checkout')).rejects.toThrow(ProductUnavailable)
  expect(request).not.toHaveBeenCalled()
  await expect(read('other')).rejects.toThrow()
  respond({}, 404)
  await expect(read(item.slug)).rejects.toThrow(ProductUnavailable)
})
it.each([
  null,
  { success: false, data: [] },
  { success: true, data: item },
  { success: true, data: [item, item] },
  { success: true, data: [{ ...item, images: [null] }] },
  {
    success: true,
    data: [{ ...item, variants: [{ ...item.variants[0], pricePaise: 1.1 }] }],
  },
  {
    success: true,
    data: [{ ...item, variants: [{ ...item.variants[0], stockQuantity: -1 }] }],
  },
])('rejects malformed catalogue %#', async body => {
  respond(body)
  await expect(read()).rejects.toThrow()
})
it('discards unsafe image URLs and never replaces service failures with demo data', async () => {
  respond({
    success: true,
    data: [
      {
        ...item,
        images: [{ ...item.images[0], imageUrl: 'javascript:void(0)' }],
      },
    ],
  })
  expect((await read()).products[0].images[0].imageUrl).toBe('')
  respond({}, 503)
  await expect(read()).rejects.toThrow()
})

it('resolves bundled optimized images against the storefront base', async () => {
  const path = '/optimized/sunflower-oil.webp'
  const product = {
    ...item,
    images: [{ ...item.images[0], imageUrl: path }],
  }

  respond({ success: true, data: [product] })
  expect((await read()).products[0].images[0].imageUrl).toBe(
    import.meta.env.BASE_URL + 'optimized/sunflower-oil.webp',
  )

  respond({ success: true, data: product })
  expect((await read(item.slug)).products[0].images[0].imageUrl).toBe(
    import.meta.env.BASE_URL + 'optimized/sunflower-oil.webp',
  )
})

it('preserves backend and external HTTP image resolution', async () => {
  const paths = [
    '/photo',
    'https://images.invalid/product.webp',
    'javascript:void(0)',
    'https://user:password@images.invalid/product.webp',
  ]

  respond({
    success: true,
    data: [
      {
        ...item,
        images: paths.map((imageUrl, index) => ({
          ...item.images[0],
          id: `image-${index}`,
          imageUrl,
          sortOrder: index,
        })),
      },
    ],
  })

  expect((await read()).products[0].images.map(i => i.imageUrl)).toEqual([
    origin + '/photo',
    'https://images.invalid/product.webp',
    '',
    '',
  ])
})

it('retains published categories and rejects malformed labels', async () => {
  const category = { id: 'a', name: 'Oils' }
  respond({ success: true, data: [{ ...item, category }] })
  expect((await read()).products[0].category).toEqual(category)
  respond({
    success: true,
    data: [{ ...item, category: { ...category, name: '' } }],
  })
  await expect(read()).rejects.toThrow()
})
