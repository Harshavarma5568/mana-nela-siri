import assert from 'node:assert/strict'

export const sesame = [
  ['white-sesame-oil', 'White Sesame Oil (White Nuvvula Oil)', 'MNS-WSES'],
  ['black-sesame-oil', 'Black Sesame Oil (Black Nuvvula Oil)', 'MNS-BSES'],
]

export const expectedOils = [
  ['Peanut Oil', 55000],
  ['Sunflower Oil', 67500],
  ['Kusuma Oil', 67500],
  ['Coconut Oil', 45000],
  ...sesame.map(([, name]) => [name, 85000]),
]

// Exercise the public DTOs. A database row alone says nothing about visibility.
export async function checkPublicCatalogue(get) {
  const list = await get('products')
  assert(list.success && Array.isArray(list.data))
  const ids = new Set()
  const variants = new Set()
  assert(!list.data.some(p => ['sesame', 'sesame-oil'].includes(p.slug)))
  for (const [name, price] of expectedOils) {
    const matches = list.data.filter(p => p.name === name)
    assert.equal(
      matches.length,
      1,
      'Missing or duplicated public product: ' + name,
    )
    const [product] = matches
    assert.match(product.slug, /^[a-z0-9-]+$/)
    const target = sesame.find(([, title]) => title === name)
    if (target) assert.equal(product.slug, target[0])
    const detail = await get('products/' + product.slug)
    assert(detail.success)
    assert.deepEqual(detail.data, product)
    assert(
      product.category?.id &&
        product.description?.trim() &&
        product.images[0]?.altText?.trim(),
    )
    const litres = product.variants.filter(v => /^1\s*l$/i.test(v.packLabel))
    assert.equal(litres.length, 1)
    const [litre] = litres
    assert.equal(litre.pricePaise, price)
    if (target) {
      assert(litre.sku.startsWith(target[2] + '-'))
      assert(litre.stockQuantity > 0)
    }
    ids.add(product.id)
    variants.add(litre.id)
  }
  assert.equal(ids.size, 6)
  assert.equal(variants.size, 6)
  return list.data
}
