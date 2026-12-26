import { stages } from '../guestOrder'
import { sales, fulfilment, recent } from './fixtures'
import { baseline } from './tariffs'
import {
  applyChange,
  currentStage,
  sequence,
  validateOperations,
  type Change,
  type Operations,
  type Order,
} from './orders'
import { Conflict, record, requireField, text } from './validation'

// Expand the dashboard's fictional week without inventing carrier events or reading customer storage.
export function sampleOrders() {
  const remaining = fulfilment.map(s => s.count)
  const orders: Order[] = []
  const dates = sales.map((_, index) => '2026-12-' + (14 + index))
  for (let day = sales.length - 1; day >= 0; day--) {
    const batch = sales[day]
    let balance = batch.paise
    for (let i = 0; i < batch.orders; i++) {
      const n = orders.length
      const seed = recent[n]
      const totalPaise = seed?.paise ?? Math.floor(balance / (batch.orders - i))
      balance -= totalPaise
      const position = seed
        ? fulfilment.findIndex(s => s.label === seed.status)
        : remaining.findIndex(count => count > 0)
      remaining[position]--
      const stage = sequence[position]
      const date = dates[day]
      const service = n % 2 ? 'express' : 'standard'
      // Fixed historical sample charges, never calculated from a destination or bottle size.
      const shippingPaise = service === 'standard' ? 5800 : 6400
      const shipped = position >= sequence.indexOf('dispatched')
      const items = [
        {
          sku: 'SAMPLE-A',
          name: 'Sample oil A',
          pack: '1 L',
          units: 1,
          unitPaise: totalPaise - shippingPaise,
        },
      ]
      if (n === 0) {
        items[0].unitPaise -= 60000
        items.push({
          sku: 'SAMPLE-B',
          name: 'Sample oil B',
          pack: '1 L',
          units: 2,
          unitPaise: 30000,
        })
      }
      orders.push({
        id: seed?.id ?? 'S-' + (1074 - n),
        date,
        time: seed?.time ?? '10:' + String(59 - i).padStart(2, '0'),
        customer: 'Sample guest ' + (n + 1),
        address: 'Example address ' + (n + 1) + ', Hyderabad, Telangana',
        pin: '500001',
        phone: '0000000000',
        payment: 'CAPTURED',
        verified: true,
        reconciliation: 'CLEAR',
        service,
        version: 1,
        shippingPaise,
        taxPaise: 0,
        totalPaise,
        items,
        shipment: shipped
          ? { number: 'MOCKPOST' + (1000 + n), date, grams: 1250 }
          : null,
        history: [{ stage, date, note: 'Imported sample status' }],
      })
    }
  }
  return orders
}

export type Write = { revision: number; key: string; change: Change }
export type Fault = 'Normal' | 'Conflict' | 'Error' | 'Lost response'
type Source = (write: Write | null, signal: AbortSignal) => Promise<unknown>
export function operationsAdapter(source: Source) {
  return async (write: Write | null, signal: AbortSignal) => {
    signal.throwIfAborted()
    if (write)
      requireField(
        text(write.key) &&
          Number.isSafeInteger(write.revision) &&
          write.revision >= 0,
        'Invalid update request.',
      )
    const response = await source(write, signal)
    signal.throwIfAborted()
    if (!record(response)) throw Error()
    if (response.status === 409) throw new Conflict()
    if (response.status !== 200) throw Error()
    validateOperations(response.data)
    if (write && response.data.revision !== write.revision + 1)
      throw new Conflict()
    return response.data
  }
}

export function previewOperations(empty = false) {
  let data: Operations = {
    revision: 0,
    orders: empty ? [] : sampleOrders(),
    tariffs: [structuredClone(baseline)],
  }
  validateOperations(data)
  const keys = new Map<string, string>()
  let fault: Fault = 'Normal'
  const request = operationsAdapter(async (write, signal) => {
    await new Promise<void>(resolve => setTimeout(resolve, 250))
    signal.throwIfAborted()
    const mode = fault
    fault = 'Normal'
    if (mode === 'Error') throw Error()
    if (write) {
      const fingerprint = JSON.stringify(write)
      if (keys.has(write.key)) {
        if (keys.get(write.key) !== fingerprint) return { status: 409 }
      } else {
        if (mode === 'Conflict') data = { ...data, revision: data.revision + 1 }
        if (write.revision !== data.revision) return { status: 409 }
        data = applyChange(data, write.change)
        keys.set(write.key, fingerprint)
        if (mode === 'Lost response') throw Error()
      }
    }
    return { status: 200, data: structuredClone(data) }
  })
  return {
    request,
    simulate(value: Fault) {
      fault = value
    },
    snapshots: () => structuredClone(data.orders),
    summary() {
      const counts = fulfilment.map((row, i) => ({
        ...row,
        count: data.orders.filter(o => currentStage(o) === sequence[i]).length,
      }))
      const latest = data.orders.slice(0, 4).map(o => ({
        id: o.id,
        time: o.time,
        paise: o.totalPaise,
        status: stages[currentStage(o)],
      }))
      const totals = sales.map(({ day }, index) => {
        const batch = data.orders.filter(
          order => order.date === '2026-12-' + (14 + index),
        )
        return {
          day,
          orders: batch.length,
          paise: batch.reduce((sum, o) => sum + o.totalPaise, 0),
        }
      })
      return { sales: totals, fulfilment: counts, recent: latest }
    },
  }
}
export type PreviewOperations = ReturnType<typeof previewOperations>
