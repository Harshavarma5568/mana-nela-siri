import { expect, it } from 'vitest'
import coordination from '../../docs/MANA-NELA-SIRI-project-coordination.md?raw'
import {
  applyChange,
  validateOperations,
  sequence,
  today,
  type Change,
  type Operations,
} from './orders'
import { baseline, serviceIds, parseRate, validateTariff } from './tariffs'
import { previewOperations, operationsAdapter } from './operationsMock'
import { Conflict } from './validation'

const signal = new AbortController().signal
const read = () => previewOperations().request(null, signal)
function advance(data: Operations, index: number): Change {
  return {
    kind: 'advance',
    id: data.orders[0].id,
    stage: sequence[index],
    date: today(),
    note: 'Sample evidence',
    shipment:
      index === 3
        ? { number: 'MOCK12345678', grams: 1700, date: today() }
        : null,
  }
}
it('matches all supplied contractual rates and dispatch origin', () => {
  const chart = coordination.split('#### Standard')[1].split('### Payments')[0]
  const rates = chart
    .split('\n')
    .filter(line => /^\| (Up to|\d|Additional kg)/.test(line))
    .map(line =>
      line
        .split('|')
        .slice(2, 6)
        .map(cell => Number(cell.trim()) * 100),
    )
  expect(rates).toHaveLength(16)
  expect(serviceIds.flatMap(id => baseline.rates[id])).toEqual(rates)
  expect(baseline.origin).toBe('500070')
})
it.each(['0', '-1', '1.001', '1e3', 'NaN', '', '9007199254740992'])(
  'rejects unsafe rates %s',
  raw => {
    const v = structuredClone(baseline)
    v.rates.standard[0][0] = parseRate(raw)
    expect(() => validateTariff(v, 1)).toThrow()
  },
)
it('versions both services without changing snapshots or dashboard revenue', async () => {
  const client = previewOperations()
  const before = await client.request(null, signal)
  const summary = client.summary()
  const rates = structuredClone(baseline.rates)
  rates.express[2][3] = parseRate('151.05')
  const next = await client.request(
    {
      key: 'test',
      revision: 0,
      change: { kind: 'rates', rates, reason: 'Mock edit' },
    },
    signal,
  )
  expect(next.tariffs[0]).toEqual(baseline)
  expect(next.tariffs[1].rates.express[2][3]).toBe(15105)
  expect(next.orders).toEqual(before.orders)
  expect(client.summary()).toEqual(summary)
})
it.each([
  { verified: false },
  { payment: 'AUTHORIZED' },
  { reconciliation: 'REQUIRED' },
  { shippingPaise: 0 },
  { totalPaise: 0 },
  { items: [] },
  { service: 'pickup' },
  { version: 99 },
])('rejects unsafe orders %#', async patch => {
  const data = await read()
  Object.assign(data.orders[0], patch)
  expect(() => applyChange(data, advance(data, 1))).toThrow()
  await expect(
    operationsAdapter(async () => ({ status: 200, data }))(null, signal),
  ).rejects.toThrow()
})
it('enforces sequential, dated, documented transitions through delivery', async () => {
  let data = await read()
  expect(() => applyChange(data, advance(data, 2))).toThrow()
  for (let i = 1; i < sequence.length; i++) {
    const change = advance(data, i)
    expect(() =>
      applyChange(data, { ...change, note: ' ' } as Change),
    ).toThrow()
    data = applyChange(data, change)
  }
  expect(data.orders[0].history.map(e => e.stage)).toEqual(sequence)
  expect(() => applyChange(data, advance(data, 5))).toThrow()
})
it.each([
  { grams: 0 },
  { grams: 1.5 },
  { date: '2026-02-31' },
  { number: 'MOCKPOST1003' },
  { number: 'bad url' },
])('rejects unsafe dispatch %#', async patch => {
  const data = await read()
  const order = data.orders[2]
  const change = advance(data, 3)
  if (change.kind !== 'advance' || !change.shipment) throw Error()
  expect(() =>
    applyChange(data, {
      ...change,
      id: order.id,
      shipment: { ...change.shipment!, ...patch },
    }),
  ).toThrow()
})
it('replays lost responses once and detects conflicts', async () => {
  const client = previewOperations()
  const data = await client.request(null, signal)
  const write = { key: 'retry', revision: 0, change: advance(data, 1) }
  client.simulate('Lost response')
  await expect(client.request(write, signal)).rejects.toThrow()
  const result = await client.request(write, signal)
  validateOperations(result)
  expect(result.orders[0].history).toHaveLength(2)
  expect(client.summary().recent[0].status).toBe('Packing')
  await expect(
    client.request({ ...write, key: 'different' }, signal),
  ).rejects.toThrow(Conflict)
  await expect(
    client.request({ ...write, change: advance(result, 2) }, signal),
  ).rejects.toThrow(Conflict)
})
