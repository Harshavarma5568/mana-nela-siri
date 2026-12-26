import { maxQuantity, validSetting, type Inventory } from './cart'
import { demoProducts } from './demoCatalogue'
import type { CartItem } from './commerce'
import { rupeesToPaise } from './currency'

export type Order = {
  id: string
  date: string
  customer: string
  phone: string
  address: string
  items: {
    productId: string
    pack: string
    quantity: number
    variantId?: string
    unitPricePaise?: number
  }[]
  totalPaise: number
  status: string
  payment: string
}

export const storeKey = 'mns-demo-v2'
export type DemoStore = {
  cart: CartItem[]
  inventory: Inventory
  orders: Order[]
  warnings: string[]
}

export function syntheticInventory(): Inventory {
  return Object.fromEntries(
    demoProducts.flatMap(p =>
      p.variants.map(v => [
        v.id,
        { pricePaise: v.pricePaise, stock: maxQuantity },
      ]),
    ),
  )
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readOrders(
  raw: unknown,
  legacy: boolean,
  warnings: string[],
): Order[] {
  if (!Array.isArray(raw)) throw new Error('Invalid order history')
  const orders: Order[] = []
  for (const entry of raw) {
    if (record(entry)) {
      const { id, date, customer, phone, address, status, payment, items } =
        entry
      const totalPaise =
        legacy && typeof entry.total === 'number'
          ? rupeesToPaise(entry.total)
          : entry.totalPaise
      if (
        typeof id === 'string' &&
        typeof date === 'string' &&
        typeof customer === 'string' &&
        typeof phone === 'string' &&
        typeof address === 'string' &&
        typeof status === 'string' &&
        typeof payment === 'string' &&
        typeof totalPaise === 'number' &&
        Number.isSafeInteger(totalPaise) &&
        totalPaise >= 0 &&
        Array.isArray(items) &&
        items.every(
          i =>
            record(i) &&
            typeof i.productId === 'string' &&
            typeof i.pack === 'string' &&
            typeof i.quantity === 'number' &&
            Number.isSafeInteger(i.quantity) &&
            i.quantity > 0,
        )
      ) {
        orders.push({
          id,
          date,
          customer,
          phone,
          address,
          status,
          payment,
          items,
          totalPaise,
        })
        continue
      }
    }
    if (!legacy) throw new Error('Invalid saved order')
    warnings.push(
      'A previous order could not be displayed. Original history retained.',
    )
  }
  return orders
}

function restoreCart(
  raw: unknown,
  legacy: boolean,
  warnings: string[],
): CartItem[] {
  const cart: CartItem[] = []
  if (!Array.isArray(raw)) throw new Error('Invalid cart')
  for (const [index, line] of raw.entries()) {
    if (record(line)) {
      const product = demoProducts.find(
        p => (legacy ? p.legacyId : p.id) === line.productId,
      )
      const variant = product?.variants.find(v =>
        legacy
          ? line.pack === '1 litre' && v.capacityMl === 1000
          : v.id === line.variantId,
      )
      const quantity = line.quantity
      if (
        product &&
        variant &&
        typeof quantity === 'number' &&
        Number.isSafeInteger(quantity) &&
        quantity > 0
      ) {
        const existing = cart.find(i => i.variantId === variant.id)
        const combined = (existing?.quantity ?? 0) + quantity
        if (combined <= maxQuantity) {
          if (existing) existing.quantity = combined
          else
            cart.push({
              productId: product.id,
              variantId: variant.id,
              quantity,
            })
          continue
        }
      }
      if (legacy && product && line.pack === '500 ml') {
        warnings.push(
          `${product.name} 500 ml is no longer offered. Choose a new size if needed.`,
        )
        continue
      }
    }
    if (!legacy) throw new Error('Invalid saved cart')
    warnings.push(
      `Legacy bag line ${index + 1} could not be imported. Check size and quantity.`,
    )
  }
  return cart
}

function legacyArray(
  storage: Storage,
  key: string,
  warnings: string[],
): unknown[] {
  const raw = storage.getItem(key)
  if (raw === null) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed
  } catch {
    // Keep the original key intact even when its JSON is unreadable.
  }
  warnings.push(`Could not read ${key}. Original data retained.`)
  return []
}

export function loadStore(storage: Storage): {
  data: DemoStore
  raw: string | null
} {
  const raw = storage.getItem(storeKey)
  if (raw === null) {
    const warnings: string[] = []
    const lines = legacyArray(storage, 'mns-cart', warnings)
    if (lines.length || storage.getItem('mns-products') !== null)
      warnings.push(
        'Previous data retained. Review imported 1L items at new demo prices. Old shared stock and prices were not applied.',
      )
    const cart = restoreCart(lines, true, warnings)
    const orders = readOrders(
      legacyArray(storage, 'mns-orders', warnings),
      true,
      warnings,
    )
    return {
      raw,
      data: { cart, orders, inventory: syntheticInventory(), warnings },
    }
  }
  const saved: unknown = JSON.parse(raw)
  if (
    !record(saved) ||
    !record(saved.inventory) ||
    !Array.isArray(saved.warnings) ||
    !saved.warnings.every(w => typeof w === 'string')
  )
    throw new Error('Invalid saved demo')
  const inventory: Inventory = {}
  for (const id of Object.keys(syntheticInventory())) {
    const entry = saved.inventory[id]
    if (
      !record(entry) ||
      typeof entry.pricePaise !== 'number' ||
      typeof entry.stock !== 'number' ||
      !validSetting(entry.pricePaise, entry.stock)
    )
      throw new Error('Invalid saved inventory')
    inventory[id] = { pricePaise: entry.pricePaise, stock: entry.stock }
  }
  return {
    raw,
    data: {
      inventory,
      cart: restoreCart(saved.cart, false, []),
      orders: readOrders(saved.orders, false, []),
      warnings: saved.warnings,
    },
  }
}

// Commit bag, stock and order snapshots together. Refuse stale tabs and failed writes.
export function persistStore(
  storage: Storage,
  previous: string | null,
  data: DemoStore,
) {
  if (storage.getItem(storeKey) !== previous) throw new Error('Storage changed')
  const raw = JSON.stringify(data)
  storage.setItem(storeKey, raw)
  return raw
}
