import { expect, it } from 'vitest'
import { catalogueIdentity } from './catalogueSlug'

it('generates a clean product slug from the display name', () => {
  expect(
    catalogueIdentity('  Café & Coconut Oil (1L) ', 'product', undefined, []),
  ).toEqual({ name: 'Café & Coconut Oil (1L)', slug: 'cafe-coconut-oil-1l' })
})

it('does not reuse product slugs, including archived products', () => {
  const rows = [
    { name: 'Coconut Oil', slug: 'coconut-oil', status: 'Archived' },
    { name: 'Coconut Oil', slug: 'coconut-oil-2', status: 'Draft' },
  ]
  expect(
    catalogueIdentity('Coconut Oil', 'product', undefined, rows).slug,
  ).toBe('coconut-oil-3')
})

it('keeps the existing product and category URLs when renaming', () => {
  const existing = { name: 'Old name', slug: 'old-name' }
  for (const kind of ['product', 'category'] as const)
    expect(catalogueIdentity('New name', kind, existing, [existing])).toEqual({
      name: 'New name',
      slug: 'old-name',
    })
})

it('uses stable unique category keys even when old categories are hidden', () => {
  const first = catalogueIdentity(
    'Cold Pressed Oils',
    'category',
    undefined,
    [],
    'abcdef1234567890',
  )
  const second = catalogueIdentity(
    'Cold Pressed Oils',
    'category',
    undefined,
    [],
    'fedcba0987654321',
  )
  expect(first.slug).toBe('cold-pressed-oils-abcdef1234567890')
  expect(second.slug).not.toBe(first.slug)
  expect(
    catalogueIdentity(
      'Cold Pressed Oils',
      'category',
      undefined,
      [],
      'abcdef1234567890',
    ),
  ).toEqual(first)
})

it('handles Telugu names, punctuation and the 160-character limit', () => {
  const first = catalogueIdentity('నూనె', 'product', undefined, [])
  expect(first.slug).toBe('product')
  expect(catalogueIdentity('!!!', 'product', undefined, [first]).slug).toBe(
    'product-2',
  )
  const long = 'a-'.repeat(100)
  const one = catalogueIdentity(long, 'product', undefined, [])
  const two = catalogueIdentity(long, 'product', undefined, [one])
  for (const slug of [one.slug, two.slug]) {
    expect(slug.length).toBeLessThanOrEqual(160)
    expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  }
  expect(two.slug).not.toBe(one.slug)
})
