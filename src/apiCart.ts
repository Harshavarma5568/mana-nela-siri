import type { CatalogueProduct } from './catalogue'

export const maxLines = 20
export const maxUnits = 100
export type Line = {
  productVariantId: string
  quantity: number
  previousPricePaise: number
}

export function decodeCart(raw: string | null): Line[] {
  if (raw === null) return []
  const rows: unknown = JSON.parse(raw)
  if (!Array.isArray(rows) || rows.length > maxLines) throw Error()
  const ids = new Set<string>()
  return rows.map((row: unknown) => {
    if (
      !row ||
      typeof row !== 'object' ||
      !('productVariantId' in row) ||
      !('quantity' in row) ||
      !('previousPricePaise' in row)
    )
      throw Error()
    const { productVariantId: id, quantity, previousPricePaise } = row
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      id.length > 128 ||
      ids.has(id) ||
      typeof quantity !== 'number' ||
      typeof previousPricePaise !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > maxUnits ||
      !Number.isSafeInteger(previousPricePaise) ||
      previousPricePaise < 1
    )
      throw Error()
    ids.add(id)
    return { productVariantId: id, quantity, previousPricePaise }
  })
}

export function reviewCart(
  lines: Line[],
  products: readonly CatalogueProduct[],
) {
  let subtotalPaise = 0
  const rows = lines.map(line => {
    const matches = (v: { id: string }) => v.id === line.productVariantId
    const product = products.find(p => p.variants.some(matches))
    const variant = product?.variants.find(matches)
    const stock =
      variant?.available === false ? 0 : (variant?.stockQuantity ?? 0)
    const amount =
      variant && stock >= line.quantity
        ? variant.pricePaise * line.quantity
        : null
    if (amount !== null) subtotalPaise += amount
    return { line, product, variant, stock, amount }
  })
  return {
    rows,
    subtotalPaise: Number.isSafeInteger(subtotalPaise) ? subtotalPaise : null,
  }
}
