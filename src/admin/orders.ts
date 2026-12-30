import { stages, type Stage } from '../guestOrder'
import { validPin } from '../delivery'
import {
  serviceIds,
  validateTariff,
  type Service,
  type Tariff,
  type Rates,
} from './tariffs'
import { record, requireField, text } from './validation'

export const sequence = Object.keys(stages) as Stage[]
type Shipment = { number: string; date: string; grams: number }
type Event = { stage: Stage; date: string; note: string }
type Line = {
  sku: string
  name: string
  pack: string
  units: number
  unitPaise: number
}
export type Order = {
  id: string
  date: string
  time: string
  customer: string
  address: string
  pin: string
  phone: string
  payment: 'CAPTURED'
  verified: true
  reconciliation: 'CLEAR'
  service: Service
  version: number
  items: Line[]
  shippingPaise: number
  taxPaise: number
  totalPaise: number
  shipment: Shipment | null
  history: Event[]
}
export type Operations = {
  revision: number
  orders: Order[]
  tariffs: Tariff[]
}
export type Change =
  | {
      kind: 'advance'
      id: string
      stage: Stage
      date: string
      note: string
      shipment: Shipment | null
    }
  | { kind: 'rates'; rates: Rates; reason: string }
export function currentStage(order: Order) {
  return order.history[order.history.length - 1].stage
}
export function nextStage(order: Order): Stage | undefined {
  return sequence[sequence.indexOf(currentStage(order)) + 1]
}
export function today() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(
    new Date(),
  )
}
function date(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  )
}
function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
function paid(row: Record<string, unknown>) {
  requireField(
    row.payment === 'CAPTURED' &&
      row.verified === true &&
      row.reconciliation === 'CLEAR',
    'Only verified, captured payments with clear reconciliation can enter fulfilment.',
  )
}
export function validateOperations(data: unknown): asserts data is Operations {
  requireField(
    record(data) &&
      Number.isSafeInteger(data.revision) &&
      Number(data.revision) >= 0 &&
      Array.isArray(data.orders) &&
      Array.isArray(data.tariffs) &&
      data.tariffs.length > 0,
    'Invalid order response.',
  )
  for (const [i, version] of data.tariffs.entries())
    validateTariff(version, i + 1)
  const orders = new Set<string>(),
    numbers = new Set<string>()
  const limit = today()
  for (const row of data.orders as unknown[]) {
    requireField(
      record(row) &&
        text(row.id) &&
        !orders.has(row.id) &&
        date(row.date) &&
        row.date <= limit &&
        text(row.time) &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(row.time) &&
        text(row.customer) &&
        text(row.address) &&
        text(row.phone) &&
        text(row.pin) &&
        validPin(row.pin),
      'Invalid order identity or address.',
    )
    orders.add(row.id)
    paid(row)
    requireField(
      serviceIds.some(service => service === row.service) &&
        positive(row.version) &&
        row.version <= data.tariffs.length &&
        (row.shippingPaise === 0 || positive(row.shippingPaise)) &&
        Number.isSafeInteger(row.taxPaise) &&
        Number(row.taxPaise) >= 0 &&
        positive(row.totalPaise) &&
        Array.isArray(row.items) &&
        row.items.length > 0,
      'Invalid paid order.',
    )
    let total = row.shippingPaise + Number(row.taxPaise)
    const skus = new Set<string>()
    for (const item of row.items as unknown[]) {
      requireField(
        record(item) &&
          text(item.name) &&
          text(item.pack) &&
          text(item.sku) &&
          !skus.has(item.sku) &&
          positive(item.units) &&
          positive(item.unitPaise),
        'Invalid order item.',
      )
      skus.add(item.sku)
      total += item.unitPaise * item.units
    }
    requireField(total === row.totalPaise, 'Inconsistent order total.')
    requireField(
      Array.isArray(row.history) && row.history.length > 0,
      'Missing order history.',
    )
    let last = row.date
    let previous = -1
    let dispatched = false
    for (const event of row.history as unknown[]) {
      requireField(
        record(event) &&
          text(event.note) &&
          date(event.date) &&
          event.date >= last &&
          event.date <= limit,
        'Enter a reason and a date between the last update and today.',
      )
      const index = sequence.findIndex(stage => stage === event.stage)
      requireField(
        index >= 0 && (previous === -1 || index === previous + 1),
        'Invalid fulfilment sequence.',
      )
      if (index >= sequence.indexOf('dispatched') && !dispatched) {
        const shipment = row.shipment
        requireField(
          record(shipment) &&
            text(shipment.number) &&
            /^[A-Z0-9]{8,32}$/.test(shipment.number) &&
            !numbers.has(shipment.number),
          'Enter a unique consignment number of 8 to 32 letters or digits.',
        )
        requireField(
          date(shipment.date) &&
            shipment.date >= last &&
            shipment.date <= event.date &&
            (event.stage !== 'dispatched' || event.date === shipment.date) &&
            positive(shipment.grams),
          'Check dispatch date and measured parcel weight in whole grams.',
        )
        numbers.add(shipment.number)
        dispatched = true
      }
      previous = index
      last = event.date
    }
    requireField(
      dispatched || row.shipment === null,
      'Shipment recorded before dispatch.',
    )
  }
}
export function applyChange(data: Operations, change: Change): Operations {
  validateOperations(data)
  const next = structuredClone(data)
  if (change.kind === 'rates') {
    const last = next.tariffs[next.tariffs.length - 1]
    const updated = {
      ...last,
      version: last.version + 1,
      rates: structuredClone(change.rates),
      reason: change.reason.trim(),
    }
    validateTariff(updated, updated.version)
    requireField(
      serviceIds.some(
        id =>
          JSON.stringify(updated.rates[id]) !== JSON.stringify(last.rates[id]),
      ),
      'Change at least one rate before saving.',
    )
    next.tariffs.push(updated)
  } else {
    const order = next.orders.find(o => o.id === change.id)
    requireField(
      order && nextStage(order) === change.stage,
      'Only the next fulfilment step is allowed.',
    )
    requireField(
      (change.stage === 'dispatched') === (change.shipment !== null),
      'Shipment details are required only at dispatch.',
    )
    if (change.shipment) order.shipment = structuredClone(change.shipment)
    order.history.push({
      stage: change.stage,
      date: change.date,
      note: change.note.trim(),
    })
  }
  next.revision++
  validateOperations(next)
  return next
}
