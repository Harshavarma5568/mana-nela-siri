import { guestErrors, type Guest } from './checkout'
import { validPin } from './delivery'

// A guest's explicit opt-in, scoped to this storefront/API on this browser.
// Never store an order token, payment data, cart, or credentials here.
export type SavedAddress = Guest & { pincode: string; savedAt: number }
type AddressStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const lifetime = 90 * 24 * 60 * 60 * 1000
export const savedAddressKey = (origin: string) =>
  'mns:saved-delivery-address:v1:' + origin

function validated(value: unknown, now: number): SavedAddress | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const {
    customerName,
    customerMobile,
    house,
    street,
    locality,
    city,
    state,
    landmark,
    pincode,
    savedAt,
  } = row
  if (
    typeof customerName !== 'string' ||
    typeof customerMobile !== 'string' ||
    typeof house !== 'string' ||
    typeof street !== 'string' ||
    typeof locality !== 'string' ||
    typeof city !== 'string' ||
    typeof state !== 'string' ||
    typeof pincode !== 'string' ||
    (landmark !== undefined && typeof landmark !== 'string') ||
    typeof savedAt !== 'number' ||
    !Number.isSafeInteger(savedAt) ||
    savedAt > now ||
    savedAt <= 0 ||
    now - savedAt >= lifetime ||
    !validPin(pincode)
  )
    return null
  const guest: Guest = {
    customerName: customerName.trim(),
    customerMobile,
    house: house.trim(),
    street: street.trim(),
    locality: locality.trim(),
    city: city.trim(),
    state: state.trim(),
    ...(landmark?.trim() ? { landmark: landmark.trim() } : {}),
  }
  if (Object.keys(guestErrors(guest)).length) return null
  return { ...guest, pincode, savedAt }
}

export function readSavedAddress(
  origin: string,
  store?: AddressStore,
  now = Date.now(),
) {
  try {
    const storage = store ?? window.localStorage
    const key = savedAddressKey(origin)
    const raw = storage.getItem(key)
    if (raw === null) return null
    let address: SavedAddress | null = null
    try {
      address = validated(JSON.parse(raw), now)
    } catch {
      /* Invalid stored data. */
    }
    if (!address) storage.removeItem(key)
    return address
  } catch {
    return null
  }
}

export function rememberAddress(
  origin: string,
  guest: Guest,
  pincode: string,
  store?: AddressStore,
  now = Date.now(),
) {
  try {
    const address = validated({ ...guest, pincode, savedAt: now }, now)
    if (!address) return null
    const storage = store ?? window.localStorage
    storage.setItem(savedAddressKey(origin), JSON.stringify(address))
    return address
  } catch {
    return null
  }
}

export function forgetAddress(origin: string, store?: AddressStore) {
  try {
    ;(store ?? window.localStorage).removeItem(savedAddressKey(origin))
    return true
  } catch {
    return false
  }
}

export function guestFromSaved(
  address: SavedAddress | null | undefined,
  pincode: string,
  city: string,
  state: string,
): Guest | null {
  const same = (a: string, b: string) =>
    a.trim().toLowerCase() === b.trim().toLowerCase()
  if (
    !address ||
    address.pincode !== pincode ||
    !same(address.city, city) ||
    !same(address.state, state)
  )
    return null
  const { customerName, customerMobile, house, street, locality, landmark } =
    address
  // Fresh quoted city/state always win. Saved data cannot establish deliverability.
  return {
    customerName,
    customerMobile,
    house,
    street,
    locality,
    landmark,
    city,
    state,
  }
}
