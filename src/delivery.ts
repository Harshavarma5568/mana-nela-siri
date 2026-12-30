export const emptyDelivery = {
  name: '',
  phone: '',
  address: '',
  city: '',
  pincode: '',
}
export type Delivery = typeof emptyDelivery

export function validPin(pin: string) {
  return /^[1-9]\d{5}$/.test(pin)
}

export function validPlace(value: string) {
  const trimmed = value.trim()
  return trimmed.length >= 2 && trimmed.length <= 100 && /\p{L}/u.test(trimmed)
}

export function validMobile(phone: string) {
  return /^[6-9]\d{9}$/.test(phone)
}

export function deliveryErrors(details: Delivery) {
  const errors: Partial<Record<keyof Delivery, string>> = {}
  if (!/\p{L}/u.test(details.name))
    errors.name = 'Enter your name using letters.'
  if (!validMobile(details.phone))
    errors.phone = 'Enter a 10-digit mobile number starting with 6 to 9.'
  if (!/[\p{L}\p{N}]/u.test(details.address))
    errors.address = 'Enter a delivery address.'
  if (!/\p{L}/u.test(details.city)) errors.city = 'Enter your city or village.'
  if (!validPin(details.pincode))
    errors.pincode = 'Enter a six-digit PIN that starts with 1 to 9.'
  return errors
}
