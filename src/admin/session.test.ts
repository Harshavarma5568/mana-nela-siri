import { it, expect } from 'vitest'
import { decodeSession } from './session'
import { previewAdapter, sales, fulfilment } from './fixtures'
const active = {
  status: 'active',
  role: 'owner',
  ownerId: 'sample',
  expiresAt: 1000,
}
it.each([
  null,
  {},
  false,
  { ...active, role: 'employee' },
  { ...active, role: 'admin' },
  { ...active, ownerId: ' ' },
  { ...active, expiresAt: Infinity },
  { ...active, expiresAt: '1000' },
  { ...active, status: 'unknown' },
])('rejects invalid owner payload %#', value => {
  expect(() => decodeSession(value)).toThrow()
})
it('expires exactly at the session deadline', () => {
  expect(decodeSession(active, 999).state).toBe('active')
  expect(decodeSession(active, 1000).state).toBe('expired')
})
it('isolates owner previews and clears access after logout', async () => {
  const adapter = previewAdapter('Unauthorized')
  const signal = new AbortController().signal
  expect(decodeSession(await adapter.session(signal)).state).toBe(
    'unauthorized',
  )
  expect(decodeSession(await adapter.login(signal)).state).toBe('active')
  expect(decodeSession(await adapter.logout(signal)).state).toBe('unauthorized')
  expect(decodeSession(await adapter.session(signal)).state).toBe(
    'unauthorized',
  )
})
it('reconciles sample orders across the dashboard', () => {
  expect(sales.reduce((sum, day) => sum + day.orders, 0)).toBe(
    fulfilment.reduce((sum, row) => sum + row.count, 0),
  )
})
