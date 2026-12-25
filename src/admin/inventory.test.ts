import { it, expect } from 'vitest'
import { applyEdit, validateSnapshot, Conflict } from './management'
import { previewCatalogue } from './managementMock'
import { stockLabel, type Adjustment, type VariantFields } from './inventory'
import { demoProducts } from '../demoCatalogue'

const signal = new AbortController().signal
const read = () => previewCatalogue().request(null, signal)
const fields: VariantFields = {
  sku: 'CUSTOM',
  packLabel: 'Test pack',
  capacityMl: 725,
  pricePaise: 12345,
  packedWeightGrams: 905,
  threshold: 5,
  active: true,
}
const stock = (
  variantId: string,
  operation: Adjustment['operation'],
  units: number,
): Adjustment => ({
  kind: 'adjust',
  variantId,
  operation,
  units,
  reason: 'Test count',
  key: crypto.randomUUID(),
})
it('keeps the fifteen demo variants isolated and never assumes packed weight', async () => {
  const data = await read()
  expect(data.inventory.rows).toHaveLength(15)
  expect(data.inventory.rows.every(row => row.packedWeightGrams === null)).toBe(
    true,
  )
  const productId = data.products[0].id
  const updated = applyEdit(data, { kind: 'variant', productId, value: fields })
  const row = updated.inventory.rows[0]
  expect(row).toMatchObject({
    ...fields,
    physical: 0,
    reserved: 0,
    available: 0,
  })
  expect(updated.products[0].variantIds).toContain(row.id)
  expect(stockLabel(row)).toBe('Out of stock')
  expect(demoProducts[0].variants).toHaveLength(3)
})
it.each([
  { sku: ' ' },
  { pricePaise: 0 },
  { pricePaise: 1.2 },
  { pricePaise: Number.MAX_SAFE_INTEGER },
  { capacityMl: 0 },
  { packedWeightGrams: null },
  { packedWeightGrams: 1.5 },
  { threshold: -1 },
  { packLabel: '' },
])('rejects unsafe settings %#', async patch => {
  const data = await read()
  expect(() =>
    applyEdit(data, {
      kind: 'variant',
      productId: data.products[0].id,
      value: { ...fields, ...patch },
    }),
  ).toThrow()
})
it('rejects case insensitive sibling and cross-product SKU collisions', async () => {
  const data = await read()
  const sku = data.inventory.rows[0].sku.toLowerCase()
  expect(() =>
    applyEdit(data, {
      kind: 'variant',
      productId: data.products[1].id,
      value: { ...fields, sku },
    }),
  ).toThrow()
})
it('does not subtract reservations twice and protects held units', async () => {
  const data = await read()
  const row = data.inventory.rows[0]
  Object.assign(row, { physical: 10, reserved: 3, available: 7 })
  validateSnapshot(data)
  const reduced = applyEdit(data, stock(row.id, 'Reduce', 3))
  expect(reduced.inventory.rows[0]).toMatchObject({
    physical: 7,
    reserved: 3,
    available: 4,
  })
  expect(stockLabel(reduced.inventory.rows[0])).toBe('Low stock')
  const corrected = applyEdit(reduced, stock(row.id, 'Correct', 3))
  expect(corrected.inventory.rows[0].available).toBe(0)
  expect(() => applyEdit(corrected, stock(row.id, 'Correct', 2))).toThrow()
  expect(() => applyEdit(corrected, stock(row.id, 'Reduce', 1))).toThrow()
  const added = applyEdit(corrected, stock(row.id, 'Add', 201))
  expect(added.inventory.rows[0].available).toBe(201)
  expect(added.inventory.movements.map(m => m.after)).toEqual([204, 3, 7])
  const edited = applyEdit(added, {
    kind: 'variant',
    productId: row.productId,
    id: row.id,
    value: fields,
  })
  expect(edited.inventory.movements[0].sku).toBe(row.sku)
  expect(edited.inventory.rows[0].reserved).toBe(3)
  edited.inventory.movements[1].before = 0
  expect(() => validateSnapshot(edited)).toThrow()
})
it('rejects malformed balances, unsafe adjustments and archived products', async () => {
  const data = await read()
  const row = data.inventory.rows[0]
  const command = stock(row.id, 'Add', 2)
  for (const patch of [
    { units: 0 },
    { units: -1 },
    { units: 1.2 },
    { units: Number.MAX_SAFE_INTEGER },
    { reason: ' ' },
    { key: '' },
  ])
    expect(() => applyEdit(data, { ...command, ...patch })).toThrow()
  const archived = applyEdit(data, {
    kind: 'status',
    id: row.productId,
    action: 'Archive',
  })
  expect(() => applyEdit(archived, command)).toThrow()
  row.available++
  expect(() => validateSnapshot(data)).toThrow()
})
it('replays an adjustment once, rejects changed requests and stale revisions', async () => {
  const client = previewCatalogue()
  const data = await client.request(null, signal)
  const request = {
    revision: data.revision,
    command: stock(data.inventory.rows[0].id, 'Add', 1),
  }
  const saved = await client.request(request, signal)
  expect(await client.request(request, signal)).toEqual(saved)
  await expect(
    client.request(
      { ...request, command: { ...request.command, units: 2 } },
      signal,
    ),
  ).rejects.toThrow(Conflict)
  await expect(
    client.request(
      { ...request, command: { ...request.command, key: 'new' } },
      signal,
    ),
  ).rejects.toThrow(Conflict)
})
