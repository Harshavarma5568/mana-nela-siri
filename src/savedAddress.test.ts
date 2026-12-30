import { expect, it } from 'vitest'
import {
  forgetAddress,
  guestFromSaved,
  readSavedAddress,
  rememberAddress,
  savedAddressKey,
} from './savedAddress'

const origin = 'https://fixture.invalid'
const now = 1_800_000_000_000
const guest = {
  customerName: 'Test Guest',
  customerMobile: '6999999999',
  house: '12',
  street: 'Test Road',
  locality: 'Test Village',
  city: 'Test Town',
  state: 'Test State',
  landmark: 'Test landmark',
}
function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
  }
}

it('saves only delivery fields; reuses the address without credentials or order data', () => {
  const store = storage()
  expect(readSavedAddress(origin, store, now)).toBeNull()
  const input = { ...guest, paymentToken: 'not-saved', items: ['not-saved'] }
  const saved = rememberAddress(origin, input, '534101', store, now)
  expect(saved).toEqual({ ...guest, pincode: '534101', savedAt: now })
  expect(readSavedAddress(origin, store, now + 100)).toEqual(saved)
  expect(store.getItem(savedAddressKey(origin))).not.toMatch(
    /paymentToken|items/,
  )
  expect(readSavedAddress('https://different.invalid', store, now)).toBeNull()
})

it('reuses only matching quoted destinations and uses fresh city/state', () => {
  const saved = rememberAddress(origin, guest, '534101', storage(), now)
  expect(guestFromSaved(saved, '500070', guest.city, guest.state)).toBeNull()
  expect(guestFromSaved(saved, '534101', 'Other Town', guest.state)).toBeNull()
  expect(guestFromSaved(saved, '534101', guest.city, 'Other State')).toBeNull()
  expect(guestFromSaved(saved, '534101', 'TEST TOWN', 'TEST STATE')).toEqual({
    ...guest,
    city: 'TEST TOWN',
    state: 'TEST STATE',
  })
})

it('replaces only when explicitly saved; removal clears only this address', () => {
  const store = storage()
  store.setItem('unrelated', 'keep')
  rememberAddress(origin, guest, '534101', store, now)
  expect(
    rememberAddress(
      origin,
      { ...guest, customerMobile: 'invalid' },
      '534101',
      store,
      now,
    ),
  ).toBeNull()
  expect(readSavedAddress(origin, store, now)?.house).toBe('12')
  rememberAddress(origin, { ...guest, house: '99' }, '534101', store, now)
  expect(readSavedAddress(origin, store, now)?.house).toBe('99')
  expect(forgetAddress(origin, store)).toBe(true)
  expect(readSavedAddress(origin, store, now)).toBeNull()
  expect(store.getItem('unrelated')).toBe('keep')
})

it('rejects expired, malformed or invalid records and tolerates blocked storage', () => {
  const store = storage()
  rememberAddress(origin, guest, '534101', store, now)
  expect(readSavedAddress(origin, store, now + 90 * 86400000)).toBeNull()
  expect(store.getItem(savedAddressKey(origin))).toBeNull()
  store.setItem(savedAddressKey(origin), '{invalid')
  expect(readSavedAddress(origin, store, now)).toBeNull()
  expect(rememberAddress(origin, guest, '000000', store, now)).toBeNull()
  const denied = {
    getItem() {
      throw Error('denied')
    },
    setItem() {
      throw Error('denied')
    },
    removeItem() {
      throw Error('denied')
    },
  }
  expect(readSavedAddress(origin, denied, now)).toBeNull()
  expect(rememberAddress(origin, guest, '534101', denied, now)).toBeNull()
  expect(forgetAddress(origin, denied)).toBe(false)
})
