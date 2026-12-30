import { imageCommands } from '../scripts/sesame-images.mjs'
import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProductGrid } from './Storefront'
import { readCatalogue } from './catalogueApi'
import { checkPublicCatalogue } from '../scripts/catalogue-acceptance.mjs'
import { fixtureCommands } from '../scripts/sesame-fixtures.mjs'

const varieties = [
  ['Peanut Oil', 'groundnut', 'MNS-GND', 55000],
  ['Sunflower Oil', 'sunflower', 'MNS-SUN', 67500],
  ['Kusuma Oil', 'kusuma', 'MNS-KUS', 67500],
  ['Coconut Oil', 'coconut', 'MNS-COC', 45000],
  [
    'White Sesame Oil (White Nuvvula Oil)',
    'white-sesame-oil',
    'MNS-WSES',
    85000,
  ],
  [
    'Black Sesame Oil (Black Nuvvula Oil)',
    'black-sesame-oil',
    'MNS-BSES',
    85000,
  ],
]

it('maps both demo bottles by SKU without stock, variant or publication commands', () => {
  const products = catalogue()
    .slice(4)
    .map(p => ({
      ...p,
      categoryId: 'oils',
      seoTitle: p.name,
      seoDescription: 'Brand logo placeholder.',
      images: [
        {
          id: p.id + '-fixture',
          imageUrl: '/optimized/logo.webp',
          sortOrder: 0,
          altText: 'Placeholder',
        },
      ],
    }))
  const rows = products.map(p => ({
    ...p.variants[0],
    capacityMl: 1000,
    productId: p.id,
  }))
  const snapshot = { products, inventory: { rows } }
  const assets = products.map(p => ({
    name: p.name,
    slug: p.slug,
    sku: p.variants[0].sku,
    imageUrl: '/optimized/' + p.slug + '.webp',
  }))
  const commands = imageCommands(snapshot, assets)
  expect(commands.map(c => c.kind)).toEqual(['product', 'product'])
  for (const [i, c] of commands.entries()) {
    expect(c.id).toBe(products[i].id)
    expect(c.value.images[0].id).toBe(products[i].images[0].id)
    expect(c.value.images[0].imageUrl).toBe(assets[i].imageUrl)
    expect(c.value.images[0].altText).toContain('demo')
    expect(c.value).not.toHaveProperty('status')
    expect(c.value).not.toHaveProperty('variants')
  }
  expect(() =>
    imageCommands(snapshot, [{ ...assets[0], sku: assets[1].sku }]),
  ).toThrow()
  products[0].images[0].imageUrl = '/optimized/approved.webp'
  expect(() => imageCommands(snapshot, assets)).toThrow()
})

function catalogue() {
  return varieties.map(([name, slug, prefix, pricePaise]) => {
    const id = 'oil-' + slug.replace(/-oil$/, '')
    return {
      id,
      name,
      slug,
      category: { id: 'oils', name: 'Oils' },
      sortOrder: 0,
      description: 'Integration fixture only.',
      images: [
        {
          id: id + '-image',
          imageUrl: '/optimized/logo.webp',
          altText: 'Placeholder',
          sortOrder: 0,
        },
      ],
      variants: [
        {
          id: id + '-1l',
          sku: prefix + '-1L',
          packLabel: '1L',
          pricePaise,
          stockQuantity: 2,
          compareAtPricePaise: null,
        },
      ],
    }
  })
}

const source = rows => async path => ({
  success: true,
  data:
    path === 'products' ? rows : rows.find(p => 'products/' + p.slug === path),
})
afterEach(() => vi.unstubAllGlobals())

it('retains all six public products through API decoding and storefront rendering', async () => {
  const rows = await checkPublicCatalogue(source(catalogue()))
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ success: true, data: rows })),
  )
  const { products } = await readCatalogue(
    'https://fixture.invalid',
    new AbortController().signal,
  )
  const html = renderToStaticMarkup(
    createElement(ProductGrid, { items: products, onOpen: () => {} }),
  )
  expect(products).toHaveLength(6)
  for (const [name, slug, prefix, price] of varieties) {
    const displayName =
      name === 'White Sesame Oil (White Nuvvula Oil)'
        ? 'White Sesame Oil'
        : name === 'Black Sesame Oil (Black Nuvvula Oil)'
          ? 'Black Sesame Oil'
          : name
    expect(html).toContain('<strong>' + displayName + '</strong>')
    expect(products.find(p => p.slug === slug).variants[0]).toMatchObject({
      sku: prefix + '-1L',
      pricePaise: price,
    })
  }
})

it.each(varieties)('rejects a public catalogue missing %s', async name => {
  await expect(
    checkPublicCatalogue(source(catalogue().filter(p => p.name !== name))),
  ).rejects.toThrow()
})

it('prepares only the two missing draft fixtures and never restocks a published product', () => {
  const rows = catalogue().slice(4)
  const snapshot = {
    categories: [{ id: 'oils', visible: true, archived: false }],
    products: rows.map(p => ({
      ...p,
      status: 'Draft',
      categoryId: 'oils',
      description: '',
      images: [],
      variantIds: [p.variants[0].id],
    })),
    inventory: {
      rows: rows.map(p => ({
        ...p.variants[0],
        productId: p.id,
        capacityMl: 1000,
        active: false,
        physical: 0,
        reserved: 0,
        packedWeightGrams: null,
        unitLengthMm: null,
        unitWidthMm: null,
        unitHeightMm: null,
        threshold: 0,
      })),
    },
  }
  const commands = fixtureCommands(snapshot)
  expect(commands.map(c => c.kind)).toEqual([
    'product',
    'variant',
    'adjust',
    'status',
    'product',
    'variant',
    'adjust',
    'status',
  ])
  expect(
    new Set(commands.filter(c => c.kind === 'adjust').map(c => c.key)).size,
  ).toBe(2)
  for (const product of snapshot.products) product.status = 'Published'
  for (const v of snapshot.inventory.rows)
    Object.assign(v, { active: true, available: 1, packedWeightGrams: 1100 })
  expect(fixtureCommands(snapshot)).toEqual([])
  snapshot.inventory.rows[0].available = 0
  expect(() => fixtureCommands(snapshot)).toThrow()
})
