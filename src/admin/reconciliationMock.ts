import type { Order } from './orders'
import type { Fault } from './operationsMock'
import { Conflict } from './validation'
import {
  decodePayments,
  decodeMessages,
  issues,
  lastEvent,
  reconciliationAdapter,
  type Transaction,
  type Message,
} from './reconciliation'

function transactions(orders: Order[]) {
  const rows = orders.map<Transaction>((o, i) => ({
    id: 'pay_sample' + i,
    gatewayOrder: 'order_sample' + i,
    orderId: o.id,
    expected: o.totalPaise,
    currency: 'INR',
    verifiedPaise: o.totalPaise,
    state: 'Captured',
    issue: null,
    at: new Date(o.date + 'T' + o.time + ':00+05:30').toISOString(),
  }))
  const first = rows[0]
  if (first) {
    for (const [i, issue] of issues.entries()) {
      rows.push({
        ...first,
        id: 'pay_exception' + i,
        ...(i === 0
          ? {}
          : { orderId: 'HOLD-' + i, gatewayOrder: 'order_hold' + i }),
        state: 'Reconciliation required',
        issue,
        verifiedPaise: first.expected + (issue === 'Amount mismatch' ? 100 : 0),
        at: new Date(Date.parse(first.at) + (i + 1) * 60000).toISOString(),
      })
    }
    for (const state of ['Pending', 'Failed'] as const)
      rows.push({
        ...first,
        id: 'pay_' + state,
        orderId: 'TRY-' + state,
        gatewayOrder: 'order_' + state,
        state,
        verifiedPaise: null,
      })
  }
  return rows
}

export function previewLedger(snapshots: Order[]) {
  const orders = new Map(snapshots.map(o => [o.id, o]))
  const payments = decodePayments(transactions(snapshots), orders)
  // Simulate a single owner outbox entry per confirmed order, independent of fulfilment.
  const messages = payments
    .filter(p => p.state === 'Captured')
    .map<Message>((p, i) => {
      const history: Message['history'] = [{ state: 'Queued', at: p.at }]
      const after = (seconds: number) =>
        new Date(Date.parse(p.at) + seconds * 1000).toISOString()
      if (i === 0) history.push({ state: 'Failed', at: after(10) })
      else if (i > 1) {
        history.push({ state: 'Sent', at: after(5) })
        if (i > 2) history.push({ state: 'Delivered', at: after(15) })
      }
      return { orderId: p.orderId, paymentId: p.id, history }
    })
  decodeMessages(messages, payments)
  const keys = new Map<string, string>()
  let fault: Fault = 'Normal'
  const request = reconciliationAdapter(
    {
      async payments(signal) {
        await new Promise(resolve => setTimeout(resolve, 200))
        signal.throwIfAborted()
        if (fault === 'Error') {
          fault = 'Normal'
          throw Error()
        }
        return structuredClone(payments)
      },
      async notifications(retry) {
        const mode = fault
        fault = 'Normal'
        if (mode === 'Conflict') return { status: 409 }
        if (retry) {
          const { key, orderId, version } = retry
          const fingerprint = JSON.stringify([orderId, version])
          if (keys.has(key)) {
            if (keys.get(key) !== fingerprint) throw new Conflict()
          } else {
            const message = messages.find(m => m.orderId === orderId)
            if (
              !message ||
              message.history.length !== version ||
              lastEvent(message).state !== 'Failed'
            )
              return { status: 409 }
            message.history.push({
              state: 'Queued',
              at: new Date(
                Math.max(Date.now(), Date.parse(lastEvent(message).at)),
              ).toISOString(),
            })
            keys.set(key, fingerprint)
            if (mode === 'Lost response') throw Error()
          }
        }
        return { status: 200, data: structuredClone(messages) }
      },
    },
    orders,
  )
  return {
    orders,
    request,
    simulate(value: Fault) {
      fault = value
    },
    summary() {
      return {
        exceptions: payments.filter(p => p.issue).length,
        failures: messages.filter(m => lastEvent(m).state === 'Failed').length,
      }
    },
  }
}
export type PreviewLedger = ReturnType<typeof previewLedger>
