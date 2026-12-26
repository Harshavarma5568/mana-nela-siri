import { it, expect } from 'vitest'
import { restoreScreen } from './navigation'

it('blocks production checkout even with a ready bag or matching order', () => {
  expect(restoreScreen('checkout', true, false, false)).toBe('cart')
  expect(restoreScreen('success', true, true, false)).toBe('cart')
  expect(restoreScreen('success', false, false, false)).toBe('cart')
  expect(restoreScreen('orders', false, false, false)).toBe('orders')
})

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
