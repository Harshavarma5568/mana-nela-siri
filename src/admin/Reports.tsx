import { useState, useEffect } from 'react'
import { Panel, Notice } from './components'
import { formatINR } from '../currency'
import { stockLabel } from './inventory'
import type { PreviewCatalogue } from './managementMock'
import type { PreviewLedger } from './reconciliationMock'
import type { PreviewOperations } from './operationsMock'
import { report, csv, type Cell, type Interval } from './reports'
import './reports.css'

type Clients = {
  lowOnly: boolean
  catalogue: PreviewCatalogue
  ledger: PreviewLedger
  operations: PreviewOperations
}
async function load(
  { catalogue, ledger, operations }: Clients,
  signal: AbortSignal,
) {
  const [snapshot, { payments }] = await Promise.all([
    catalogue.request(null, signal),
    ledger.request(null, signal),
  ])
  const names = new Map(
    snapshot.products
      .filter(p => p.status !== 'Archived')
      .map(p => [p.id, p.name]),
  )
  const stock = snapshot.inventory.rows
    .filter(r => names.has(r.productId))
    .map(r => [
      names.get(r.productId)!,
      r.sku,
      r.packLabel,
      r.physical,
      r.reserved,
      r.available,
      r.threshold,
      stockLabel(r),
    ])
  return { stock, payments, orders: operations.snapshots() }
}
function Table({
  title,
  columns,
  rows,
  chart = false,
}: {
  title: string
  columns: string[]
  rows: Cell[][]
  chart?: boolean
}) {
  function download() {
    const url = URL.createObjectURL(
      new Blob(['\uFEFF', csv([columns, ...rows])], {
        type: 'text/csv;charset=utf-8',
      }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = 'preview-' + title + '.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const max = chart ? Math.max(1, ...rows.map(r => Number(r[2]))) : 1
  return (
    <Panel title={title}>
      {rows.length ? (
        <>
          <button onClick={download} aria-label={'Export ' + title + ' CSV'}>
            Export CSV
          </button>
          <div
            className="or-scroll"
            role="region"
            aria-label={title}
            tabIndex={0}
          >
            <table aria-label={title}>
              <thead>
                <tr>
                  {columns.map(c => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j}>
                        {chart && j === 2 ? (
                          <>
                            <meter
                              aria-label="Gross relative to peak"
                              max={max}
                              value={Number(v)}
                            />
                            {formatINR(Number(v))}
                          </>
                        ) : (
                          v
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p>No matching records.</p>
      )}
    </Panel>
  )
}
function Summary({
  data,
  lowOnly,
}: {
  lowOnly: boolean
  data: Awaited<ReturnType<typeof load>>
}) {
  const [from, start] = useState(''),
    [to, end] = useState('')
  const [interval, group] = useState<Interval>('Daily')
  const result = report(data.orders, data.payments, from, to, interval)
  const money = (n: number | null) =>
    n === null ? 'Data unavailable' : formatINR(n)
  const metrics = [
    ['Gross merchandise sales', money(result.gross)],
    ['Captured payments', money(result.captured)],
    ['Paid orders', result.count],
    ['Average merchandise order value', money(result.average)],
    ['Verified refunds', money(result.refunds)],
    ['Net collected amount', money(result.netCollected)],
    ['Net merchandise revenue', money(result.netMerchandise)],
  ]
  const stockHeaders = [
    'Product',
    'SKU',
    'Pack',
    'Physical',
    'Reserved',
    'Available',
    'Threshold',
    'Status',
  ]
  return (
    <div className="or-view">
      <div className="or-controls">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={e => start(e.target.value)}
          />
        </label>
        <label>
          Through
          <input type="date" value={to} onChange={e => end(e.target.value)} />
        </label>
        <label>
          Group sales
          <select
            value={interval}
            onChange={e => group(e.target.value as Interval)}
          >
            <option>Daily</option>
            <option>Weekly</option>
            <option>Monthly</option>
          </select>
        </label>
        <button
          onClick={() => {
            start('')
            end('')
          }}
        >
          All dates
        </button>
      </div>
      <p>
        Payment dates in India · Weeks start Monday. Gross sales exclude
        separate shipping and tax. Refund data is unavailable in this preview.
      </p>
      {to && from > to ? (
        <p role="alert">Choose an end date on or after the start date.</p>
      ) : (
        <>
          <dl>
            {metrics.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {!result.count && <p role="status">No paid orders in this range.</p>}
          {(
            [
              ['Sales by period', result.periods],
              ['Products', result.products],
              ['Variants', result.variants],
            ] as const
          ).map(([title, rows], i) => (
            <Table
              key={title}
              title={title}
              chart
              columns={[
                i ? title : interval,
                i ? 'Units' : 'Paid orders',
                'Gross (INR · CSV in paise)',
              ]}
              rows={rows.map(r => [r.label, r.units, r.gross])}
            />
          ))}
          <Table
            title="Current fulfilment of paid orders"
            columns={['Stage', 'Orders']}
            rows={result.fulfilment}
          />
          <Table
            title="Payment reconciliation"
            columns={['Status or exception', 'Transactions']}
            rows={result.reconciliation}
          />
        </>
      )}
      <h2>Inventory · Current snapshot across all dates</h2>
      <Table
        title="Low and out of stock"
        columns={stockHeaders}
        rows={data.stock.filter(row => row.at(-1) !== 'In stock')}
      />
      {!lowOnly && (
        <Table title="Inventory" columns={stockHeaders} rows={data.stock} />
      )}
    </div>
  )
}
export function Reports({ lowOnly, ledger, operations, catalogue }: Clients) {
  const [data, set] = useState<Awaited<ReturnType<typeof load>> | null>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    load({ ledger, operations, catalogue, lowOnly }, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) set(value)
      })
      .catch(() => {
        if (!controller.signal.aborted) set(null)
      })
    return () => controller.abort()
  }, [ledger, operations, catalogue, lowOnly, attempt])
  return (
    <>
      <h1>Reports</h1>
      {data ? (
        <Summary lowOnly={lowOnly} data={data} />
      ) : data === null ? (
        <Notice
          error
          title="Reports unavailable"
          description="Could not read preview records."
          action="Retry"
          onAction={() => {
            set(undefined)
            retry(attempt + 1)
          }}
        />
      ) : (
        <p role="status">Loading reports…</p>
      )}
    </>
  )
}
