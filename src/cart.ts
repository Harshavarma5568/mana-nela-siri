import type { CartItem } from './commerce'
import { demoProducts } from './demoCatalogue'

export function resolveVariant({
  productId,
  variantId,
}: Pick<CartItem, 'productId' | 'variantId'>) {
  return demoProducts
    .find(p => p.id === productId)
    ?.variants.find(v => v.id === variantId)
}

export const maxQuantity = 100
// Keep even a full bag of every demo pack within safe integer arithmetic.
const maxUnitPaise = Math.floor(
  Number.MAX_SAFE_INTEGER /
    (maxQuantity * demoProducts.flatMap(p => p.variants).length),
)
export type Inventory = Record<string, { pricePaise: number; stock: number }>

export function validSetting(price: number, stock: number) {
  return (
    Number.isSafeInteger(price) &&
    price > 0 &&
    price <= maxUnitPaise &&
    Number.isSafeInteger(stock) &&
    stock >= 0 &&
    stock <= maxQuantity
  )
}

export function changeQuantity(
  cart: CartItem[],
  item: CartItem,
  inventory: Inventory,
): CartItem[] | null {
  const variant = resolveVariant(item)
  if (!variant || !Number.isSafeInteger(item.quantity) || item.quantity < 0)
    return null
  const current = cart.find(line => line.variantId === item.variantId)
  if (item.quantity === 0)
    return cart.filter(line => line.variantId !== item.variantId)
  if (item.quantity > (current?.quantity ?? 0) && !canSupply(item, inventory))
    return null
  return current
    ? cart.map(line => (line === current ? item : line))
    : [...cart, item]
}

export function canSupply(item: CartItem, inventory: Inventory) {
  const variant = resolveVariant(item)
  const setting = inventory[item.variantId]
  return (
    !!variant &&
    variant.available !== false &&
    !!setting &&
    validSetting(setting.pricePaise, setting.stock) &&
    Number.isSafeInteger(item.quantity) &&
    item.quantity > 0 &&
    item.quantity <= setting.stock
  )
}

export function bagSummary(cart: CartItem[], inventory: Inventory) {
  const subtotalPaise = cart.reduce((sum, item) => {
    const setting = inventory[item.variantId]
    if (
      !resolveVariant(item) ||
      !setting ||
      !validSetting(setting.pricePaise, setting.stock) ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > maxQuantity
    )
      throw new RangeError('Invalid bag line')
    return sum + setting.pricePaise * item.quantity
  }, 0)
  return {
    subtotalPaise,
    shippingPaise: null,
    totalPaise: null,
    ready: cart.length > 0 && cart.every(item => canSupply(item, inventory)),
  }
}
