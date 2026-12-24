import { expect, it } from 'vitest'
import { loadStore, persistStore, storeKey } from './demoStore'

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  } as Storage
}

it('imports exact legacy packs, merges duplicates and preserves the original keys', () => {
  const line = { productId: 'peanut', pack: '1 litre', quantity: 2 }
  const original = JSON.stringify([
    line,
    line,
    { ...line, pack: '500 ml' },
    null,
    { ...line, quantity: -1 },
    { ...line, productId: 'unknown' },
  ])
  const storage = memory({ 'mns-cart': original, 'mns-products': '[]' })
  const { raw, data } = loadStore(storage)
  expect(data.cart).toEqual([
    {
      productId: 'demo-groundnut-oil',
      variantId: 'demo-groundnut-oil-1l',
      quantity: 4,
    },
  ])
  expect(data.warnings).toHaveLength(5)
  expect(data.warnings.join(' ')).toContain('500 ml')
  persistStore(storage, raw, { ...data, cart: [] })
  expect(storage.getItem('mns-cart')).toBe(original)
  expect(storage.getItem('mns-products')).toBe('[]')
  expect(loadStore(storage).data.cart).toEqual([])
})

it('retains legacy order totals and labels across status changes', () => {
  const original = JSON.stringify([
    {
      id: 'old',
      customer: 'Test',
      phone: '',
      address: '',
      status: 'Placed',
      payment: 'demo',
      date: '',
      total: 123.45,
      items: [{ productId: 'peanut', pack: '500 ml', quantity: 1 }],
    },
  ])
  const storage = memory({ 'mns-orders': original })
  const { data } = loadStore(storage)
  data.orders[0].status = 'Delivered'
  persistStore(storage, null, data)
  expect(loadStore(storage).data.orders[0]).toMatchObject({
    totalPaise: 12345,
    status: 'Delivered',
    items: [{ pack: '500 ml' }],
  })
  expect(storage.getItem('mns-orders')).toBe(original)
})

it.each(['{', 'null', '{}'])(
  'warns and retains malformed legacy data %s',
  raw => {
    const storage = memory({ 'mns-cart': raw })
    const { data } = loadStore(storage)
    expect(data.warnings.length).toBeGreaterThan(0)
    persistStore(storage, null, data)
    expect(storage.getItem('mns-cart')).toBe(raw)
  },
)

it('blocks stale writes and refuses to replace damaged versioned storage', () => {
  const storage = memory()
  const { data } = loadStore(storage)
  storage.setItem(storeKey, 'broken')
  expect(() => loadStore(storage)).toThrow()
  expect(() => persistStore(storage, null, data)).toThrow()
  expect(storage.getItem(storeKey)).toBe('broken')
})

it('restores independent stock and prices without trusting damaged inventory', () => {
  const storage = memory()
  const { data } = loadStore(storage)
  const variantId = 'demo-sesame-oil-2l'
  data.inventory[variantId] = { stock: 3, pricePaise: 12345 }
  data.cart = [{ productId: 'demo-sesame-oil', variantId, quantity: 2 }]
  persistStore(storage, null, data)
  expect(loadStore(storage).data).toEqual(data)
  data.inventory[variantId].stock = -1
  storage.setItem(storeKey, JSON.stringify(data))
  expect(() => loadStore(storage)).toThrow('inventory')
})
