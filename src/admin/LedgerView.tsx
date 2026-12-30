import { useCallback, useEffect, useState, useRef } from 'react'
import { formatINR } from '../currency'
import { services } from '../shipping'
import { Panel } from './components'
import type { Order } from './orders'
import type { Fault } from './operationsMock'
import { Conflict } from './validation'
import {
  deliveryStates,
  issues,
  lastEvent,
  paymentStates,
  type Ledger,
  type Message,
  type Retry,
  type Transaction,
} from './reconciliation'
import type { PreviewLedger } from './reconciliationMock'
import './ledger.css'

function date(at: string) {
  return (
    new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST'
  )
}
function PaymentDetail({ payment: p }: { payment: Transaction }) {
  return (
    <div className="ledger-detail">
      <strong>
        {p.issue ??
          (p.state === 'Captured'
            ? 'Backend verified capture'
            : 'No verified capture')}
      </strong>
      <p>
        Razorpay order {p.gatewayOrder} · Payment {p.id}
      </p>
      <p>
        Expected {formatINR(p.expected)} · Verified amount{' '}
        {p.verifiedPaise === null ? 'unavailable' : formatINR(p.verifiedPaise)}{' '}
        · INR
      </p>
      <p>
        {date(p.at)} ·{' '}
        {p.state === 'Captured'
          ? 'Cleared for fulfilment'
          : 'This transaction cannot authorize fulfilment'}
      </p>
    </div>
  )
}
function Preview({
  order: o,
  message: m,
  retry,
}: {
  order: Order
  message: Message
  retry: () => void
}) {
  const subtotal = o.items.reduce((sum, i) => sum + i.units * i.unitPaise, 0)
  return (
    <div className="ledger-detail">
      <strong>Paid order preview · Verified payment for {o.id}</strong>
      <p>
        {o.customer} · {o.phone}
        <br />
        {o.address} {o.pin}
      </p>
      {o.items.map(i => (
        <p key={i.sku}>
          {i.name} · {i.pack} × {i.units} · {formatINR(i.unitPaise * i.units)}
        </p>
      ))}
      <p>
        {services[o.service]} · Subtotal {formatINR(subtotal)} · Shipping{' '}
        {formatINR(o.shippingPaise)} · Tax {formatINR(o.taxPaise)} · Paid{' '}
        {formatINR(o.totalPaise)}
      </p>
      <p>
        Private reference · /admin → Orders → {o.id} (owner session required)
      </p>
      <strong>Notification history</strong>
      {m.history.map((event, i) => (
        <p key={i}>
          {date(event.at)} · {event.state}
        </p>
      ))}
      {lastEvent(m).state === 'Failed' && (
        <button className="cm-primary" onClick={retry}>
          Retry notification
        </button>
      )}
    </div>
  )
}

export function LedgerView({
  client,
  notifications,
}: {
  client: PreviewLedger
  notifications: boolean
}) {
  const [data, setData] = useState<Ledger>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState('')
  const [fault, setFault] = useState<Fault>('Normal')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const pending = useRef<Retry | null>(null)
  const active = useRef<AbortController | null>(null)
  const load = useCallback(
    async (retry: Retry | null) => {
      if (active.current) return
      const controller = new AbortController()
      active.current = controller
      pending.current = retry
      setBusy(true)
      setError('')
      try {
        const result = await client.request(retry, controller.signal)
        if (!controller.signal.aborted) {
          setData(result)
          pending.current = null
        }
      } catch (e) {
        if (controller.signal.aborted) return
        if (e instanceof Conflict) {
          pending.current = null
          setError('Records changed. Reload the latest preview.')
        } else setError('Request interrupted. Retry to check the result.')
      } finally {
        if (!controller.signal.aborted) {
          active.current = null
          setBusy(false)
        }
      }
    },
    [client],
  )
  useEffect(() => {
    void load(null)
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [load])
  function run(retry: Retry | null) {
    client.simulate(fault)
    setFault('Normal')
    void load(retry)
  }
  const rows = notifications ? data?.messages : data?.payments
  const results = rows?.filter(item => {
    const fields =
      'id' in item
        ? [item.id, item.gatewayOrder, item.state, item.issue]
        : [item.paymentId, lastEvent(item).state]
    return (
      (!filter || fields.includes(filter)) &&
      [item.orderId, ...fields]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
  })
  return (
    <div className="cm ops ledger">
      <div className="oa-heading">
        <h1>{notifications ? 'Notifications' : 'Payments'}</h1>
      </div>
      <div className="cm-context">
        <p>Synthetic records only · Read-only payments · No messages sent</p>
        <label>
          Next request
          <select
            disabled={busy}
            value={fault}
            onChange={e => setFault(e.target.value as Fault)}
          >
            {[
              'Normal',
              'Conflict',
              'Error',
              ...(notifications ? ['Lost response'] : []),
            ].map(f => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <button disabled={busy} onClick={() => run(pending.current)}>
          {error ? 'Retry' : 'Refresh'}
        </button>
      </div>
      {busy ? (
        <p role="status">Loading preview…</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        results && (
          <Panel
            title={
              notifications ? 'Notification preview' : 'Razorpay transactions'
            }
            aside={
              results.length + (results.length === 1 ? ' record' : ' records')
            }
          >
            <div className="cm-filters">
              <label>
                Search
                <input
                  type="search"
                  placeholder="Order or reference"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </label>
              <label>
                Status or exception
                <select
                  value={filter}
                  onChange={e => setFilter(e.target.value)}
                >
                  <option value="">All records</option>
                  {(notifications
                    ? deliveryStates
                    : [...paymentStates, ...issues]
                  ).map(s => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
            {!results.length && <p role="status">No matching records.</p>}
            {results.map(item => {
              const payment = 'id' in item
              const id = payment ? item.id : item.paymentId
              const state = payment ? item.state : lastEvent(item).state
              const expanded = selected === id
              return (
                <div key={id} className="ledger-row">
                  <button
                    aria-expanded={expanded}
                    onClick={() => setSelected(expanded ? '' : id)}
                  >
                    <strong>{item.orderId}</strong>
                    <span>{id}</span>
                    <span>
                      {payment
                        ? formatINR(item.expected)
                        : date(lastEvent(item).at)}
                    </span>
                    <span
                      className={
                        state === 'Failed' ||
                        state === 'Reconciliation required'
                          ? 'ledger-alert'
                          : ''
                      }
                    >
                      {payment && item.issue ? item.issue : state}
                    </span>
                  </button>
                  {expanded &&
                    (payment ? (
                      <PaymentDetail payment={item} />
                    ) : (
                      <Preview
                        message={item}
                        order={client.orders.get(item.orderId)!}
                        retry={() =>
                          run({
                            orderId: item.orderId,
                            version: item.history.length,
                            key: crypto.randomUUID(),
                          })
                        }
                      />
                    ))}
                </div>
              )
            })}
          </Panel>
        )
      )}
    </div>
  )
}
