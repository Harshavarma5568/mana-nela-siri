import { currentStage, type Order } from './orders'
import type { Transaction } from './reconciliation'
import { stages } from '../guestOrder'

export type Interval = 'Daily' | 'Weekly' | 'Monthly'
type Refund = {
  id: string
  paymentId: string
  verified: boolean
  status: 'processed' | 'pending' | 'failed'
  paise: number
  merchandisePaise?: number
}
type RefundFeed = { complete: boolean; records: Refund[] }
type Row = { label: string; units: number; gross: number }
const ist = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' })
function period(date: string, interval: Interval) {
  if (interval === 'Monthly') return date.slice(0, 7)
  if (interval === 'Daily') return date
  const day = new Date(date + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7))
  return day.toISOString().slice(0, 10)
}
function amount(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid report amount')
  return n
}
function add(
  rows: Map<string, Row>,
  label: string,
  units: number,
  gross: number,
) {
  const row = rows.get(label) ?? { label, units: 0, gross: 0 }
  row.units += units
  row.gross = amount(row.gross + gross)
  rows.set(label, row)
}
// Refunds follow the original capture, including later processed refunds.
function refundTotals(paid: Set<string>, feed?: RefundFeed) {
  if (feed?.complete !== true)
    return { refunds: null, goods: 0, allocated: false }
  const seen = new Set<string>()
  let refunds = 0,
    goods = 0,
    allocated = true
  for (const r of feed.records) {
    if (
      r.verified !== true ||
      r.status !== 'processed' ||
      !paid.has(r.paymentId) ||
      seen.has(r.id)
    )
      continue
    seen.add(r.id)
    refunds = amount(refunds + amount(r.paise))
    if (r.merchandisePaise === undefined) allocated = false
    else {
      amount(r.paise - r.merchandisePaise)
      goods = amount(goods + amount(r.merchandisePaise))
    }
  }
  return { refunds, goods, allocated }
}
export function report(
  orders: Order[],
  payments: Transaction[],
  from = '',
  to = '',
  interval: Interval = 'Daily',
  feed?: RefundFeed,
) {
  const byId = new Map(orders.map(o => [o.id, o]))
  const paid = new Set<string>(),
    seen = new Set<string>()
  const periods = new Map<string, Row>(),
    products = new Map<string, Row>(),
    variants = new Map<string, Row>()
  const fulfilment = new Map<string, number>(),
    reconciliation = new Map<string, number>()
  let captured = 0,
    gross = 0
  for (const p of payments) {
    const date = ist.format(new Date(p.at))
    if (seen.has(p.id) || (from && date < from) || (to && date > to)) continue
    seen.add(p.id)
    const state = p.issue ?? p.state
    reconciliation.set(state, (reconciliation.get(state) ?? 0) + 1)
    const o = byId.get(p.orderId)
    if (
      !o?.verified ||
      o.payment !== 'CAPTURED' ||
      o.reconciliation !== 'CLEAR' ||
      p.state !== 'Captured' ||
      p.issue !== null ||
      p.verifiedPaise !== o.totalPaise ||
      p.expected !== o.totalPaise
    )
      continue
    byId.delete(o.id)
    captured = amount(captured + p.verifiedPaise)
    const value = amount(o.totalPaise - o.shippingPaise - o.taxPaise)
    paid.add(p.id)
    gross = amount(gross + value)
    add(periods, period(date, interval), 1, value)
    const stage = stages[currentStage(o)]
    fulfilment.set(stage, (fulfilment.get(stage) ?? 0) + 1)
    for (const item of o.items) {
      const line = amount(item.unitPaise * item.units)
      add(products, item.name, item.units, line)
      add(
        variants,
        [item.name, item.pack, item.sku].join(' · '),
        item.units,
        line,
      )
    }
  }
  const { refunds, goods, allocated } = refundTotals(paid, feed)
  return {
    captured,
    gross,
    count: paid.size,
    average: paid.size ? Math.round(gross / paid.size) : null,
    refunds,
    netCollected: refunds === null ? null : amount(captured - refunds),
    netMerchandise: allocated ? amount(gross - goods) : null,
    periods: [...periods.values()].sort((a, b) =>
      a.label.localeCompare(b.label),
    ),
    products: [...products.values()],
    variants: [...variants.values()],
    fulfilment: [...fulfilment],
    reconciliation: [...reconciliation],
  }
}

export type Cell = string | number
export function csv(rows: Cell[][]) {
  return rows
    .map(row =>
      row
        .map(cell => {
          const value = String(cell)
          const prefix = /^[\s\p{Cf}\p{Cc}]*[=+@＝＋－＠-]|^[\t\r\n]/u.test(
            value,
          )
            ? "'"
            : ''
          return '"' + prefix + value.replaceAll('"', '""') + '"'
        })
        .join(','),
    )
    .join('\r\n')
}
