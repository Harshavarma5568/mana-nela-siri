import { it, expect, vi } from 'vitest'
import { ownerApi } from './ownerApi'
import {
  applyEdit,
  Conflict,
  validateSnapshot,
  type Snapshot,
  type Content,
} from './management'
import { previewCatalogue, managementAdapter } from './managementMock'
import { demoProducts } from '../demoCatalogue'
import { readImage, maxImageBytes } from './productImages'
const signal = new AbortController().signal
const read = () => previewCatalogue().request(null, signal)
it('isolates five products and preserves all fifteen variant references through publication and archive', async () => {
  let data = await read()
  expect(data.products).toHaveLength(5)
  const variants = demoProducts.flatMap(p => p.variants.map(v => v.id))
  expect(variants).toHaveLength(15)
  const id = data.products[0].id
  for (const action of [
    'Publish',
    'Unpublish',
    'Republish',
    'Archive',
  ] as const)
    data = applyEdit(data, { kind: 'status', action, id })
  expect(data.products.flatMap(p => p.variantIds)).toEqual(variants)
  expect(data.products[0].status).toBe('Archived')
  expect(() =>
    applyEdit(data, { kind: 'status', action: 'Publish', id }),
  ).toThrow()
  const restored = applyEdit(data, { kind: 'status', action: 'Restore', id })
  expect(restored.products[0]).toEqual({ ...data.products[0], status: 'Draft' })
  expect((await read()).products[0].status).toBe('Draft')
})
it('blocks deletion until every product is deleted and recovers the category before its products', async () => {
  let data = await read()
  const id = data.categories[0].id
  const remove = { kind: 'archiveCategory', id } as const
  expect(() => applyEdit(data, remove)).toThrow(/move or delete/i)
  for (const product of data.products)
    data = applyEdit(data, {
      kind: 'status',
      id: product.id,
      action: 'Archive',
    })
  data = applyEdit(data, remove)
  const restore = {
    kind: 'status',
    id: data.products[0].id,
    action: 'Restore',
  } as const
  expect(() => applyEdit(data, restore)).toThrow()
  data = applyEdit(data, { kind: 'restoreCategory', id })
  expect(applyEdit(data, restore).products[0].status).toBe('Draft')
})
it('supports new categories and 40 products without touching demo fixtures', async () => {
  let data = await read()
  data = applyEdit(data, {
    kind: 'category',
    value: { name: 'Fixture', slug: 'fixture', visible: true },
  })
  const id = data.categories[1].id
  data = applyEdit(data, { kind: 'move', id, direction: -1 })
  expect(data.categories[0].id).toBe(id)
  for (let i = 0; i < 35; i++) {
    const value: Content = {
      name: 'Fixture ' + i,
      slug: 'fixture-' + i,
      description: '',
      categoryId: id,
      images: [],
      seoTitle: '',
      seoDescription: '',
    }
    data = applyEdit(data, { kind: 'product', value })
  }
  expect(data.products).toHaveLength(40)
  expect(data.products[0].status).toBe('Draft')
  expect(() =>
    applyEdit(data, {
      kind: 'status',
      action: 'Publish',
      id: data.products[0].id,
    }),
  ).toThrow()
  expect(demoProducts).toHaveLength(5)
})
it('rejects duplicates, invalid publication and allows hiding a published category', async () => {
  const data = await read()
  const [product] = data.products
  expect(() => applyEdit(data, { kind: 'product', value: product })).toThrow()
  expect(() =>
    applyEdit(data, { kind: 'status', id: product.id, action: 'Republish' }),
  ).toThrow()
  const published = applyEdit(data, {
    kind: 'status',
    id: product.id,
    action: 'Publish',
  })
  const category = published.categories[0]
  const hidden = applyEdit(published, {
    kind: 'category',
    id: category.id,
    value: { ...category, visible: false },
  })
  expect(hidden.categories[0].visible).toBe(false)
  expect(hidden.products[0].status).toBe('Published')
  const broken = structuredClone(published)
  broken.products[0].images[0].altText = ' '
  expect(() => validateSnapshot(broken)).toThrow()
})
it('rejects malformed responses without trusting external image sources', async () => {
  const data = await read()
  const altered: Snapshot = structuredClone(data)
  altered.products[0].images[0].imageUrl = 'https://example.org/image'
  for (const value of [
    null,
    {},
    altered,
    { ...data, categories: [] },
    { ...data, products: [null] },
    { ...data, revision: -1 },
  ]) {
    await expect(
      managementAdapter(async () => ({ status: 200, data: value }))(
        null,
        signal,
      ),
    ).rejects.toThrow()
  }
})
it('rejects stale writes and allows retry after transient failures', async () => {
  const client = previewCatalogue()
  const change = {
    revision: 0,
    command: {
      kind: 'category' as const,
      value: { name: 'New', slug: 'new', visible: true },
    },
  }
  client.simulate('Error')
  await expect(client.request(change, signal)).rejects.toThrow()
  expect((await client.request(change, signal)).revision).toBe(1)
  await expect(client.request(change, signal)).rejects.toThrow(Conflict)
})
it('rejects oversized, mismatched and unsafe files', async () => {
  for (const file of [
    new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }),
    new File(['not an image'], 'a.jpg', { type: 'image/jpeg' }),
    new File([new Uint8Array(maxImageBytes + 1)], 'a.png', {
      type: 'image/png',
    }),
  ])
    await expect(readImage(file)).rejects.toThrow()
})

it('restores Honey without changing its URL, ID or product associations', async () => {
  const original = await read()
  const honey = { name: 'Honey', slug: 'honey-original', visible: true }
  const created = applyEdit(original, { kind: 'category', value: honey })
  const id = created.categories.at(-1)!.id
  const hidden = applyEdit(created, {
    kind: 'category',
    id,
    value: { ...honey, visible: false },
  })
  const enabled = applyEdit(hidden, { kind: 'restoreCategory', id })
  expect(enabled.categories).toEqual(created.categories)
  const archived = applyEdit(enabled, { kind: 'archiveCategory', id })
  expect(archived.categories).toEqual(original.categories)
  expect(archived.archivedCategories).toEqual([
    { ...honey, visible: false, id },
  ])
  for (const value of [
    { ...honey, name: ' HONEY ', slug: 'honey-new' },
    { ...honey, name: 'Different' },
  ]) {
    expect(() => applyEdit(archived, { kind: 'category', value })).toThrow(
      /name or slug/,
    )
  }
  const restored = applyEdit(archived, { kind: 'restoreCategory', id })
  expect(restored.categories).toEqual(created.categories)
  expect(restored.archivedCategories).toEqual([])
  expect(restored.products).toEqual(original.products)
  expect(() => applyEdit(restored, { kind: 'restoreCategory', id })).toThrow()
})
it.each([
  ['CATEGORY_IN_USE', /move or delete/i],
  ['RESTORE_CATEGORY_FIRST', /restore the deleted category/i],
  ['CATEGORY_NAME_TAKEN', /category name/i],
  ['CATEGORY_SLUG_TAKEN', /category URL/i],
  ['CATEGORY_DISABLED', /restore and enable/i],
] as const)(
  'reports %s separately from stock conflicts',
  async (error, message) => {
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ status: 409, error }, { status: 409 }))
    try {
      const api = ownerApi('https://example.test', vi.fn())
      await expect(api.request(null, signal)).rejects.toThrow(message)
    } finally {
      fetcher.mockRestore()
    }
  },
)

it('retains the chosen primary and bundled image in order', async () => {
  const snapshot = await read()
  const row = snapshot.products[0]
  const legacy = { ...row.images[0], sortOrder: 1 }
  const primary = {
    ...legacy,
    id: 'new',
    imageUrl:
      'https://images.example.org/products/' + crypto.randomUUID() + '.webp',
    sortOrder: 0,
  }
  row.images = [primary, legacy]
  validateSnapshot(snapshot)
  row.images.reverse()
  expect(() => validateSnapshot(snapshot)).toThrow()
})
