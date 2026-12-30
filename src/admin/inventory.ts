import type { CatalogueVariant } from '../catalogue'
import { maxLines, maxUnits } from '../apiCart'
import type { Snapshot } from './management'
import { record, requireField, text } from './validation'

export type VariantFields = Pick<
  CatalogueVariant,
  'sku' | 'packLabel' | 'pricePaise' | 'capacityMl' | 'packedWeightGrams'
> & {
  active: boolean
  threshold: number
  unitLengthMm?: number | null
  unitWidthMm?: number | null
  unitHeightMm?: number | null
}
export type StockRow = VariantFields & {
  id: string
  productId: string
  physical: number
  reserved: number
  available: number
}
export type Operation = 'Add' | 'Reduce' | 'Correct'
export type Adjustment = {
  kind: 'adjust'
  variantId: string
  operation: Operation
  units: number
  reason: string
  key: string
}
export type InventoryCommand =
  | Adjustment
  | { kind: 'variant'; productId: string; id?: string; value: VariantFields }
type Movement = Adjustment & {
  id: string
  sku: string
  actor: string
  at: number
  before: number
  after: number
  reserved: number
}
export type InventoryData = { rows: StockRow[]; movements: Movement[] }

export const defaultThreshold = 4
export const stockLabel = (row: StockRow) =>
  row.available === 0
    ? 'Out of stock'
    : row.available <= row.threshold
      ? 'Low stock'
      : 'In stock'
const maximumPrice = Math.floor(Number.MAX_SAFE_INTEGER / (maxLines * maxUnits))
function whole(n: unknown, min = 0): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min
}
function validAdjustment(
  row: Record<string, unknown>,
): row is Record<string, unknown> & Adjustment {
  return (
    row.kind === 'adjust' &&
    text(row.variantId) &&
    text(row.key) &&
    text(row.reason) &&
    (row.operation === 'Add' ||
      row.operation === 'Reduce' ||
      row.operation === 'Correct') &&
    whole(row.units, row.operation === 'Correct' ? 0 : 1)
  )
}
function target(before: number, operation: Operation, units: number) {
  return operation === 'Correct'
    ? units
    : before + (operation === 'Add' ? units : -units)
}

export function validateInventory(
  data: unknown,
  owners: Map<string, string>,
): asserts data is InventoryData {
  requireField(
    record(data) && Array.isArray(data.rows) && Array.isArray(data.movements),
    'Invalid inventory.',
  )
  const ids = new Set<string>(),
    skus = new Set<string>()
  const balances = new Map<string, number>()
  for (const row of data.rows as unknown[]) {
    requireField(
      record(row) &&
        text(row.id) &&
        text(row.productId) &&
        owners.get(row.id) === row.productId &&
        !ids.has(row.id),
      'Invalid variant reference.',
    )
    ids.add(row.id)
    requireField(
      text(row.sku) && !skus.has(row.sku.trim().toUpperCase()),
      'Enter a unique SKU.',
    )
    skus.add(row.sku.trim().toUpperCase())
    requireField(
      text(row.packLabel) && whole(row.capacityMl, 1),
      'Enter a pack label and positive capacity in ml.',
    )
    requireField(
      whole(row.pricePaise, 1) && row.pricePaise <= maximumPrice,
      'Enter a positive price in whole paise within safe order limits.',
    )
    requireField(
      typeof row.active === 'boolean' &&
        (whole(row.packedWeightGrams, 1) ||
          (!row.active && row.packedWeightGrams === null)),
      'Enter a measured packed weight in whole grams.',
    )
    requireField(
      [row.unitLengthMm, row.unitWidthMm, row.unitHeightMm].every(
        n => n == null || (whole(n, 1) && n <= 10000),
      ) &&
        whole(row.threshold) &&
        whole(row.physical) &&
        whole(row.reserved) &&
        whole(row.available) &&
        row.physical === row.available + row.reserved,
      'Invalid stock quantities or threshold.',
    )
    balances.set(row.id, row.physical)
  }
  requireField(ids.size === owners.size, 'Missing inventory records.')
  const keys = new Set<string>(),
    movements = new Set<string>()
  // Audit entries are newest first. Each balance must lead back to its predecessor.
  for (const entry of data.movements as unknown[]) {
    requireField(
      record(entry) &&
        validAdjustment(entry) &&
        text(entry.sku) &&
        text(entry.actor) &&
        text(entry.id) &&
        !keys.has(entry.key) &&
        !movements.has(entry.id) &&
        whole(entry.at, 1) &&
        entry.at <= 8640000000000000 &&
        whole(entry.before) &&
        whole(entry.after) &&
        whole(entry.reserved) &&
        entry.before >= entry.reserved &&
        entry.after >= entry.reserved &&
        entry.before !== entry.after &&
        balances.get(entry.variantId) === entry.after &&
        target(entry.before, entry.operation, entry.units) === entry.after,
      'Invalid stock history.',
    )
    keys.add(entry.key)
    movements.add(entry.id)
    balances.set(entry.variantId, entry.before)
  }
}

export function updateInventory(data: Snapshot, command: InventoryCommand) {
  const { rows, movements } = data.inventory
  if (command.kind === 'variant') {
    const product = data.products.find(p => p.id === command.productId)
    requireField(
      product && product.status !== 'Archived',
      'Choose a product that has not been deleted.',
    )
    const fields = command.value
    requireField(
      whole(fields.packedWeightGrams, 1),
      'Enter the actual packed weight in grams.',
    )
    const settings = {
      sku: fields.sku.trim(),
      packLabel: fields.packLabel.trim(),
      active: fields.active,
      capacityMl: fields.capacityMl,
      pricePaise: fields.pricePaise,
      threshold: fields.threshold,
      packedWeightGrams: fields.packedWeightGrams,
    }
    if (command.id !== undefined) {
      const row = rows.find(
        r => r.id === command.id && r.productId === product.id,
      )
      requireField(row, 'Variant unavailable.')
      Object.assign(row, settings)
    } else {
      const id = crypto.randomUUID()
      product.variantIds.push(id)
      rows.unshift({
        ...settings,
        id,
        productId: product.id,
        physical: 0,
        reserved: 0,
        available: 0,
      })
    }
    return
  }
  requireField(
    validAdjustment(command),
    'Enter whole units and a reason for this adjustment.',
  )
  const row = rows.find(r => r.id === command.variantId)
  requireField(
    row &&
      data.products.some(
        p => p.id === row.productId && p.status !== 'Archived',
      ),
    'Variant unavailable.',
  )
  const before = row.physical
  const after = target(before, command.operation, command.units)
  requireField(
    whole(after) && after >= row.reserved,
    'Physical stock cannot fall below reserved units or zero.',
  )
  requireField(before !== after, 'The correction must change physical stock.')
  row.physical = after
  row.available = after - row.reserved
  movements.unshift({
    ...command,
    reason: command.reason.trim(),
    id: crypto.randomUUID(),
    sku: row.sku,
    actor: 'Preview owner',
    at: Date.now(),
    before,
    after,
    reserved: row.reserved,
  })
}
