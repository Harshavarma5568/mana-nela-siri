import { useEffect, useRef, useState } from 'react'
import { Panel } from './components'
import { today } from './orders'
import type { OwnerApi } from './ownerApi'
import { Conflict, InvalidEdit, record, text } from './validation'
import { Fields, Fulfil, PreferencesForm, type Row } from './BusinessRecords'

const routes = {
  Orders: 'operations',
  Payments: 'payments',
  Reports: 'reports',
  Settings: 'settings',
  Audit: 'audit',
}
type Section = keyof typeof routes
type Props = { section: Section; api: OwnerApi }
const statuses = {
  NEW: 'New Orders',
  PACKED: 'Packed / Ready to Dispatch',
  SHIPPED: 'Dispatched',
  DELIVERED: 'Delivered',
}
const labels: Record<string, string> = {
  awaiting_packing: 'New Order',
  packing: 'New Order',
  ready_for_dispatch: 'Packed',
  dispatched: 'Dispatched',
  in_transit: 'Dispatched',
  delivered: 'Delivered',
}
function identifier(id: unknown) {
  return text(id) && /^[\w-]{1,128}$/.test(id)
}
export function Business({ section, api }: Props) {
  const [page, setPage] = useState(1)
  const [queue, setQueue] = useState(true)
  const [filter, setFilter] = useState('')
  const [range, setRange] = useState(() =>
    new URLSearchParams({ from: today(), to: today() }).toString(),
  )
  const [detail, open] = useState('')
  const [attempt, reload] = useState(0)
  const [message, notify] = useState('')
  const [busy, lock] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const [loaded, setLoaded] = useState<{ path: string; result?: Row }>()
  const orders = section === 'Orders'
  const reports = section === 'Reports'
  const route = orders && !queue ? 'orders' : routes[section]
  const path =
    detail ||
    (reports
      ? 'reports?' + range
      : section === 'Settings'
        ? route
        : route + '?page=' + page + filter)
  const key = path + ':' + attempt
  const data = loaded?.path === key ? loaded.result : undefined
  useEffect(() => {
    const c = new AbortController()
    async function load() {
      const response = await api.send(path, undefined, c.signal)
      if (reports) {
        const summary = await api.send(
          'payments/summary?' + range,
          undefined,
          c.signal,
        )
        const preferences = await api.send('settings', undefined, c.signal)
        const low =
          record(preferences.data) &&
          preferences.data.stock === 'Low and out of stock'
        if (!Array.isArray(response.stock)) throw Error()
        const { stock, ...sales } = response
        return {
          sales,
          summary,
          inventoryScope: low ? 'Low and out of stock' : 'All variants',
          inventory: low
            ? stock.filter(r => record(r) && r.low === true)
            : stock,
        }
      }
      if (orders) {
        if (response.status !== 200) throw Error()
        if (!record(response.data)) throw Error()
        return response.data
      }
      return response
    }
    load()
      .then(result => {
        if (!c.signal.aborted) setLoaded({ path: key, result })
      })
      .catch(() => {
        if (!c.signal.aborted) setLoaded({ path: key })
      })
    return () => {
      c.abort()
      pending.current?.abort()
    }
  }, [api, key, path, range, reports, orders, section])
  function refresh() {
    reload(n => n + 1)
  }
  async function perform(target: string, body?: Row) {
    if (pending.current) return
    const c = new AbortController()
    pending.current = c
    lock(true)
    notify('')
    try {
      if (body) {
        const result = await api.send(target, body, c.signal)
        const accepted =
          target === 'settings'
            ? Number.isSafeInteger(result.revision) && record(result.data)
            : target.endsWith('/review')
              ? result.recorded === true
              : result.status === 200 && !!result.data
        if (!accepted) throw Error()
      } else await api.csv(target, range, c.signal)
      if (!c.signal.aborted) {
        notify(body ? 'Recorded.' : 'Download requested.')
        if (body) refresh()
      }
    } catch (error) {
      if (!c.signal.aborted) {
        notify(
          error instanceof Conflict
            ? 'Record changed or no longer eligible. Refresh before retrying.'
            : error instanceof InvalidEdit
              ? 'Check the fields and date range. Use official social profile URLs.'
              : body
                ? 'Outcome uncertain. Check history before resubmitting.'
                : 'Export unavailable. Try a shorter range.',
        )
        if (body && !(error instanceof InvalidEdit)) refresh()
      }
    } finally {
      pending.current = null
      lock(false)
    }
  }
  const rows = data?.orders ?? data?.rows ?? data?.data
  const list = Array.isArray(rows) ? rows.filter(record) : []
  const next =
    section === 'Payments' ? page < 9999 && list.length > 0 : !!data?.nextPage
  return (
    <Panel
      title={
        detail ? 'Details' : orders && queue ? 'Paid fulfilment queue' : section
      }
    >
      <fieldset className="oa-business" disabled={busy}>
        {detail ? (
          <button onClick={() => open('')}>Back to {section}</button>
        ) : (
          <>
            {orders && (
              <form
                onSubmit={e => {
                  e.preventDefault()
                  const params = new URLSearchParams()
                  const form = new FormData(e.currentTarget)
                  for (const k of ['q', 'status']) {
                    const v = String(form.get(k)).trim()
                    if (v) params.set(k, v)
                  }
                  setFilter(params.size ? '&' + params : '')
                  setQueue(form.get('view') === 'paid')
                  setPage(1)
                  refresh()
                }}
              >
                <label>
                  View
                  <select name="view" defaultValue={queue ? 'paid' : 'all'}>
                    <option value="paid">Verified and allocated</option>
                    <option value="all">All orders (read only)</option>
                  </select>
                </label>
                <label>
                  Search
                  <input
                    name="q"
                    defaultValue={new URLSearchParams(filter).get('q') ?? ''}
                    maxLength={80}
                    placeholder="Reference, customer or consignment"
                  />
                </label>
                <label>
                  Status
                  <select
                    name="status"
                    defaultValue={
                      new URLSearchParams(filter).get('status') ?? ''
                    }
                  >
                    <option value="">All Orders</option>
                    {Object.entries(statuses).map(([s, title]) => (
                      <option key={s} value={s}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
                <button>Apply filters</button>
              </form>
            )}
            {reports && (
              <form
                onSubmit={e => {
                  e.preventDefault()
                  const f = new FormData(e.currentTarget)
                  refresh()
                  setRange(
                    new URLSearchParams({
                      from: String(f.get('from')),
                      to: String(f.get('to')),
                    }).toString(),
                  )
                }}
              >
                {['from', 'to'].map(k => (
                  <label key={k}>
                    {k} (IST)
                    <input
                      type="date"
                      name={k}
                      required
                      defaultValue={today()}
                    />
                  </label>
                ))}
                <button>Apply dates</button>
                <p>
                  Applied range {new URLSearchParams(range).get('from')} to{' '}
                  {new URLSearchParams(range).get('to')} (IST). Exports use the
                  applied dates. Inventory shows current stock using the
                  settings filter. CSV includes all stock. Net totals are
                  unavailable because the refund feed is incomplete.
                </p>
                {data &&
                  ['orders', 'payments', 'sales', 'inventory', 'movements'].map(
                    k => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => void perform(k)}
                      >
                        Export {k} CSV
                      </button>
                    ),
                  )}
              </form>
            )}
            {section === 'Payments' && (
              <p>
                Review notes are audited. They cannot settle or refund payments.
                Pages group attempts by order.
              </p>
            )}
          </>
        )}
        <button
          onClick={() => {
            notify('')
            refresh()
          }}
        >
          Refresh
        </button>
        <p role="status">{busy ? 'Working...' : message}</p>
        {!data ? (
          loaded?.path === key ? (
            <p role="alert">Unavailable. Check filters and refresh.</p>
          ) : (
            <p role="status">Loading...</p>
          )
        ) : detail || reports ? (
          <Fields value={data} />
        ) : section === 'Settings' && record(rows) ? (
          <PreferencesForm
            key={key}
            data={rows}
            revision={data.revision}
            save={perform}
          />
        ) : Array.isArray(rows) ? (
          <div key={key}>
            {!list.length && <p>No matching records on this page.</p>}
            {list.map((row, i) => (
              <details key={i}>
                <summary>
                  {[
                    row.id,
                    row.orderId,
                    row.customer,
                    Array.isArray(row.history)
                      ? labels[String(row.history.at(-1)?.stage)]
                      : row.stage,
                    row.state,
                    row.status,
                    row.action,
                    row.createdAt,
                  ]
                    .filter(text)
                    .join(' · ') || 'Record ' + (i + 1)}
                </summary>
                {orders && queue ? (
                  <>
                    <Fields
                      value={{
                        payment: row.payment,
                        items: row.items,
                        phone: row.phone,
                        address: row.address,
                        pin: row.pin,
                        shippingPaise: row.shippingPaise,
                        totalPaise: row.totalPaise,
                        parcel: row.parcel,
                        shipment: row.shipment,
                      }}
                    />
                    <details>
                      <summary>Advanced details</summary>
                      {identifier(row.id) && (
                        <button onClick={() => open('orders/' + row.id)}>
                          Full order details
                        </button>
                      )}
                      <Fields value={row} />
                    </details>
                  </>
                ) : (
                  <Fields value={row} />
                )}
                {orders && !queue && identifier(row.id) && (
                  <button onClick={() => open('orders/' + row.id)}>
                    Full order details
                  </button>
                )}
                {orders && queue && (
                  <Fulfil row={row} revision={data.revision} save={perform} />
                )}
                {section === 'Payments' && identifier(row.paymentId) && (
                  <>
                    <button onClick={() => open('payments/' + row.paymentId)}>
                      Payment history
                    </button>
                    <form
                      onSubmit={e => {
                        e.preventDefault()
                        void perform('payments/' + row.paymentId + '/review', {
                          reason: new FormData(e.currentTarget).get('reason'),
                        })
                      }}
                    >
                      <label>
                        Review action
                        <select required name="reason" defaultValue="">
                          <option value="">Select</option>
                          <option>INVESTIGATING</option>
                          <option>ESCALATED</option>
                          <option>CHECKED_RECORDS</option>
                        </select>
                      </label>
                      <button>Record review note</button>
                    </form>
                  </>
                )}
              </details>
            ))}
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>{' '}
            Page {page}{' '}
            <button disabled={!next} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        ) : (
          <p role="alert">Invalid response. Refresh.</p>
        )}
      </fieldset>
    </Panel>
  )
}
