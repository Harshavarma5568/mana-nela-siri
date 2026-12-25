import { useEffect, useRef, useState } from 'react'
import { services } from '../shipping'
import { stages } from '../guestOrder'
import { formatINR } from '../currency'
import { Panel } from './components'
import {
  currentStage,
  sequence,
  type Order,
  type Change,
  type Operations,
} from './orders'
import { serviceIds } from './tariffs'
import { Conflict, InvalidEdit } from './validation'
import type { PreviewOperations, Fault, Write } from './operationsMock'
import { OrderView } from './OrderView'
import { TariffEditor } from './TariffEditor'
import './management.css'
import './operations.css'

const pageSize = 10
function OrderList({
  orders,
  open,
}: {
  orders: Order[]
  open: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [stage, setStage] = useState('')
  const [service, setService] = useState('')
  const [page, setPage] = useState(0)
  const results = orders.filter(
    o =>
      (!stage || stage === currentStage(o)) &&
      (!service || service === o.service) &&
      [o.id, o.customer, o.shipment?.number ?? ''].some(v =>
        v.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  const pages = Math.max(1, Math.ceil(results.length / pageSize))
  const index = Math.min(page, pages - 1)
  return (
    <Panel title="Paid orders" aside={results.length + ' verified captures'}>
      <div className="cm-filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Order, customer or consignment"
            value={query}
            onChange={e => {
              setPage(0)
              setQuery(e.target.value)
            }}
          />
        </label>
        <label>
          Fulfilment
          <select
            value={stage}
            onChange={e => {
              setPage(0)
              setStage(e.target.value)
            }}
          >
            <option value="">All stages</option>
            {sequence.map(s => (
              <option value={s} key={s}>
                {stages[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Service
          <select
            value={service}
            onChange={e => {
              setPage(0)
              setService(e.target.value)
            }}
          >
            <option value="">All services</option>
            {serviceIds.map(s => (
              <option key={s} value={s}>
                {services[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!results.length ? (
        <p role="status">No matching paid orders.</p>
      ) : (
        <>
          <div
            className="cm-scroll"
            role="region"
            tabIndex={0}
            aria-label="Paid orders"
          >
            <table>
              <thead>
                <tr>
                  {['Order', 'Customer', 'Service', 'Stage', 'Paid total'].map(
                    label => (
                      <th key={label}>{label}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {results
                  .slice(index * pageSize, (index + 1) * pageSize)
                  .map(o => (
                    <tr key={o.id}>
                      <th scope="row">
                        <button onClick={() => open(o.id)}>{o.id}</button>
                        <small>{o.date}</small>
                      </th>
                      <td>{o.customer}</td>
                      <td>
                        {services[o.service]}
                        <small>{o.shipment?.number}</small>
                      </td>
                      <td>
                        <span>{stages[currentStage(o)]}</span>
                      </td>
                      <td>{formatINR(o.totalPaise)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <footer>
            <button disabled={!index} onClick={() => setPage(index - 1)}>
              Previous
            </button>
            <span aria-live="polite">
              Page {index + 1} of {pages}
            </span>
            <button
              disabled={index + 1 === pages}
              onClick={() => setPage(index + 1)}
            >
              Next
            </button>
          </footer>
        </>
      )}
    </Panel>
  )
}

export function OperationsView({
  client,
  section,
}: {
  client: PreviewOperations
  section: 'Orders' | 'Shipping'
}) {
  const [data, setData] = useState<Operations>()
  const [selected, setSelected] = useState('')
  const [fault, setFault] = useState<Fault>('Normal')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<Write | null>()
  const [notice, setNotice] = useState('')
  const active = useRef<AbortController | null>(null)
  const banner = useRef<HTMLDivElement>(null)
  const order = data?.orders.find(o => o.id === selected)
  useEffect(() => {
    const controller = new AbortController()
    client
      .request(null, controller.signal)
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) {
          setError('Unable to load the preview.')
          setRetry(null)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => {
      controller.abort()
      active.current?.abort()
    }
  }, [client])
  async function run(write: Write | null) {
    if (active.current || busy) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await client.request(write, controller.signal)
      setData(result)
      setRetry(undefined)
      setNotice(write ? 'Saved in the preview.' : 'Latest preview loaded.')
    } catch (reason) {
      if (controller.signal.aborted) return
      if (reason instanceof InvalidEdit) {
        setError(reason.message)
        setRetry(undefined)
      } else if (reason instanceof Conflict) {
        setError('The preview changed. Reload before editing.')
        setRetry(null)
      } else {
        setError('Request interrupted. Retry to check the result.')
        setRetry(write)
      }
    } finally {
      active.current = null
      if (!controller.signal.aborted) {
        setBusy(false)
        banner.current?.focus()
      }
    }
  }
  function submit(change: Change) {
    if (!data || retry !== undefined || busy) return
    client.simulate(fault)
    setFault('Normal')
    void run({ change, key: crypto.randomUUID(), revision: data.revision })
  }
  function open(id: string) {
    setSelected(id)
    setError('')
    setNotice('')
    banner.current?.focus()
  }
  const locked = busy || retry !== undefined
  return (
    <div className="cm ops">
      <div className="oa-heading">
        <h1>{section}</h1>
      </div>
      <div className="cm-context">
        <p>
          In-memory simulation · Synthetic orders only. No carrier updates are
          fetched.
        </p>
        <label>
          Next save
          <select
            disabled={locked}
            value={fault}
            onChange={e => setFault(e.target.value as Fault)}
          >
            {['Normal', 'Conflict', 'Error', 'Lost response'].map(v => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <div ref={banner} tabIndex={-1} className="ops-banner">
        {error ? (
          <div role="alert">
            {error}
            {retry !== undefined && (
              <button disabled={busy} onClick={() => void run(retry)}>
                {retry === null && data ? 'Reload preview' : 'Retry'}
              </button>
            )}
          </div>
        ) : (
          <p role="status">{busy ? 'Loading preview…' : notice}</p>
        )}
      </div>
      {data &&
        (section === 'Shipping' ? (
          <TariffEditor
            key={data.revision}
            versions={data.tariffs}
            busy={locked}
            submit={submit}
          />
        ) : order ? (
          <OrderView
            order={order}
            back={() => open('')}
            busy={locked}
            submit={submit}
          />
        ) : (
          <OrderList orders={data.orders} open={open} />
        ))}
    </div>
  )
}
