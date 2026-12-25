import { it, expect } from 'vitest'
import { restoreScreen } from './navigation'

it('does not reopen a stale delivery form after checkout', () => {
  expect(restoreScreen('checkout', false)).toBe('cart')
  expect(restoreScreen('checkout', true)).toBe('checkout')
})
it('avoids attributing a later confirmation to an earlier order', () => {
  expect(restoreScreen('success', false, true)).toBe('success')
  expect(restoreScreen('success', true)).toBe('orders')
  expect(restoreScreen('detail', false)).toBe('detail')
  expect(restoreScreen('unknown', true)).toBe('home')
})

it('returns to home for legacy admin history entries', () => {
  expect(restoreScreen('admin', true)).toBe('home')
})
