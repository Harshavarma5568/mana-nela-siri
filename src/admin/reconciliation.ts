import type { Order } from './orders'
import { Conflict, record, text } from './validation'

export const issues = [
  'Duplicate payment',
  'Late capture',
  'Amount mismatch',
  'Expired reservation',
] as const
export const paymentStates = [
  'Captured',
  'Pending',
  'Failed',
  'Reconciliation required',
] as const
export const deliveryStates = ['Queued', 'Sent', 'Delivered', 'Failed'] as const
type Issue = (typeof issues)[number]
export type Transaction = {
  id: string
  orderId: string
  gatewayOrder: string
  state: (typeof paymentStates)[number]
  issue: Issue | null
  at: string
  expected: number
  verifiedPaise: number | null
  currency: 'INR'
}
type Event = { state: (typeof deliveryStates)[number]; at: string }
export type Message = { orderId: string; paymentId: string; history: Event[] }
export type Retry = { orderId: string; version: number; key: string }
export type Ledger = { payments: Transaction[]; messages: Message[] }
function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid reconciliation response')
}
function timestamp(value: unknown): value is string {
  return (
    text(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  )
}
function amount(value: unknown) {
  return Number.isSafeInteger(value) && Number(value) > 0
}
export function decodePayments(
  raw: unknown,
  orders: Map<string, Order>,
): Transaction[] {
  check(Array.isArray(raw))
  const ids = new Set<string>(),
    paid = new Set<string>()
  for (const row of raw) {
    check(
      record(row) &&
        text(row.id) &&
        /^pay_\w+$/.test(row.id) &&
        !ids.has(row.id) &&
        text(row.gatewayOrder) &&
        /^order_\w+$/.test(row.gatewayOrder) &&
        text(row.orderId) &&
        timestamp(row.at) &&
        row.currency === 'INR' &&
        amount(row.expected),
    )
    ids.add(row.id)
    const order = orders.get(row.orderId)
    if (order) check(order.totalPaise === row.expected)
    if (row.state === 'Captured') {
      check(
        order?.verified === true &&
          order.payment === 'CAPTURED' &&
          order.reconciliation === 'CLEAR' &&
          !paid.has(row.orderId) &&
          row.issue === null &&
          row.verifiedPaise === row.expected,
      )
      paid.add(row.orderId)
    } else if (row.state === 'Reconciliation required') {
      check(
        issues.some(i => i === row.issue) &&
          amount(row.verifiedPaise) &&
          (row.issue === 'Amount mismatch') ===
            (row.verifiedPaise !== row.expected),
      )
    } else
      check(
        (row.state === 'Pending' || row.state === 'Failed') &&
          row.issue === null &&
          row.verifiedPaise === null,
      )
  }
  return raw
}
export function decodeMessages(
  raw: unknown,
  payments: Transaction[],
): Message[] {
  check(Array.isArray(raw))
  const eligible = new Map(
    payments.filter(p => p.state === 'Captured').map(p => [p.orderId, p]),
  )
  for (const row of raw) {
    check(
      record(row) &&
        text(row.orderId) &&
        Array.isArray(row.history) &&
        row.history.length,
    )
    const payment = eligible.get(row.orderId)
    check(payment && payment.id === row.paymentId)
    eligible.delete(row.orderId)
    let previous = payment.at
    let allowed = ['Queued']
    for (const event of row.history) {
      check(
        record(event) &&
          text(event.state) &&
          allowed.includes(event.state) &&
          timestamp(event.at) &&
          event.at >= previous,
      )
      previous = event.at
      allowed =
        event.state === 'Queued'
          ? ['Sent', 'Failed']
          : event.state === 'Sent'
            ? ['Delivered', 'Failed']
            : event.state === 'Failed'
              ? ['Queued']
              : []
    }
  }
  return raw
}
export function lastEvent(message: Message) {
  return message.history[message.history.length - 1]
}
type Source = {
  payments: (signal: AbortSignal) => Promise<unknown>
  notifications: (retry: Retry | null, signal: AbortSignal) => Promise<unknown>
}
export function reconciliationAdapter(
  source: Source,
  orders: Map<string, Order>,
) {
  return async (retry: Retry | null, signal: AbortSignal): Promise<Ledger> => {
    signal.throwIfAborted()
    const payments = decodePayments(await source.payments(signal), orders)
    signal.throwIfAborted()
    if (retry)
      check(
        text(retry.key) &&
          amount(retry.version) &&
          payments.some(
            p => p.orderId === retry.orderId && p.state === 'Captured',
          ),
      )
    const response = await source.notifications(retry, signal)
    signal.throwIfAborted()
    if (record(response) && response.status === 409) throw new Conflict()
    check(record(response) && response.status === 200)
    const messages = decodeMessages(response.data, payments)
    if (retry)
      check(
        messages.find(m => m.orderId === retry.orderId)?.history[retry.version]
          ?.state === 'Queued',
      )
    return { payments, messages }
  }
}
