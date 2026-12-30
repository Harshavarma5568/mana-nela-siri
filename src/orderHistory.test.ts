import { expect, it, vi, afterEach } from 'vitest'
import {
  forget,
  parseGrant,
  saveConfirmed,
  savedOrders,
  retrieve,
} from './orderHistory'

const token = 'h1.1800000000000.' + 'x'.repeat(43)
const grant = { orderNumber: 'MNS-1', token }
afterEach(() => {
  vi.unstubAllGlobals()
})
it('persists only history credentials and forgets just this order', async () => {
  const map = new Map([['bag', 'keep']])
  const storage = {
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
    clear: () => map.clear(),
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ token })))
  await saveConfirmed(
    'https://example.com',
    grant.orderNumber,
    'payment-secret',
    new AbortController().signal,
  )
  expect(savedOrders(storage)).toEqual([grant])
  expect([...map.values()]).toEqual(['keep', token])
  forget(storage, grant)
  expect([...map.values()]).toEqual(['keep'])
  expect(parseGrant('MNS-1:' + token.slice(3))).toBeNull()
})
it.each([404, 410])(
  'handles denied access %i without putting proof in URL',
  async status => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status }))
    vi.stubGlobal('fetch', fetch)
    expect(
      await retrieve(
        'https://example.com',
        grant,
        new AbortController().signal,
      ),
    ).toContain(status === 410 ? 'expired' : 'unavailable')
    expect(fetch.mock.calls[0][0].href).toBe(
      'https://example.com/api/orders/history',
    )
  },
)

it('rejects inconsistent receipt totals', async () => {
  const data = {
    ...grant,
    paymentStatus: 'CAPTURED',
    orderStatus: 'CONFIRMED',
    reconciliationStatus: 'CLEAR',
    currency: 'INR',
    totalPaise: 120,
    shippingFeePaise: 20,
    taxPaise: 0,
    subtotalPaise: 100,
    confirmedAt: '2026-01-01T00:00:00Z',
    status: 'packing',
    consignmentNumber: null,
    history: [],
    items: [
      {
        productName: 'Fixture',
        variantLabel: 'Pack',
        quantity: 1,
        lineTotalPaise: 100,
      },
    ],
  }
  const read = (totalPaise: number) => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ success: true, data: { ...data, totalPaise } }),
    )
    return retrieve('https://example.com', grant, new AbortController().signal)
  }
  await expect(read(120)).resolves.toMatchObject({ totalPaise: 120 })
  await expect(read(121)).rejects.toThrow()
})
