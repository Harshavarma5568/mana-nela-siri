import { useEffect, useState } from 'react'
import { Boxes, PackageCheck, PackageOpen, TriangleAlert } from 'lucide-react'
import { Metric, Panel } from './components'
import { formatINR } from '../currency'
import { stockLabel } from './inventory'
import type { Snapshot } from './management'
import type { StockEditor } from './InventoryEditor'
import './inventory.css'

export function Inventory({
  movements,
  data,
  product,
  setProduct,
  edit,
}: {
  movements?: import('./ownerApi').OwnerApi['movements']
  data: Snapshot
  product: string
  setProduct: (id: string) => void
  edit: (editor: StockEditor) => void
}) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const products = new Map(data.products.map(p => [p.id, p]))
  const rows = data.inventory.rows.filter(row => {
    const p = products.get(row.productId)!
    return (
      (!product || product === p.id) &&
      (!category || category === p.categoryId) &&
      (!status || status === stockLabel(row)) &&
      [p.name, row.sku, row.packLabel].some(field =>
        field.toLowerCase().includes(search.trim().toLowerCase()),
      )
    )
  })
  const ids = new Set(rows.map(row => row.id))
  const [page, setPage] = useState(1)
  const [ledger, setLedger] = useState<
    Snapshot['inventory']['movements'] | null
  >()
  useEffect(() => {
    if (!movements) return
    const controller = new AbortController()
    movements(page, controller.signal)
      .then(rows => {
        if (!controller.signal.aborted) setLedger(rows)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLedger(null)
      })
    return () => controller.abort()
  }, [page, movements])
  function go(n: number) {
    setLedger(undefined)
    setPage(n)
  }
  const history = (
    movements ? (ledger ?? []) : data.inventory.movements
  ).filter(entry => ids.has(entry.variantId))
  const low = rows.filter(row => stockLabel(row) === 'Low stock').length
  const out = rows.filter(row => row.available === 0).length
  return (
    <div className="stock-board">
      <div className="oa-metrics">
        <Metric
          label="Variants"
          icon={Boxes}
          value={rows.length}
          note="Matching filters"
        />
        <Metric
          label="In stock"
          icon={PackageCheck}
          value={rows.length - low - out}
          note="Above threshold"
        />
        <Metric
          label="Low stock"
          icon={PackageOpen}
          value={low}
          note="At or below threshold"
        />
        <Metric
          label="Out of stock"
          icon={TriangleAlert}
          value={out}
          note="No available units"
        />
      </div>
      <Panel
        title="Variant inventory"
        aside={movements ? 'Live stock' : 'Synthetic stock'}
      >
        <div className="cm-filters">
          <label>
            Search
            <input
              type="search"
              placeholder="Product, SKU or pack"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </label>
          <label>
            Product
            <select value={product} onChange={e => setProduct(e.target.value)}>
              <option value="">All products</option>
              {data.products.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Category
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
            >
              <option value="">All categories</option>
              {data.categories.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Stock status
            <select value={status} onChange={e => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option>In stock</option>
              <option>Low stock</option>
              <option>Out of stock</option>
            </select>
          </label>
        </div>
        <div className="stock-info">
          <small>
            Available already excludes reservations. Unknown weight stays
            unconfirmed.
          </small>
          <button
            onClick={() => {
              setSearch('')
              setProduct('')
              setCategory('')
              setStatus('')
            }}
          >
            Clear filters
          </button>
        </div>
        {!rows.length ? (
          <p role="status">No matching variants.</p>
        ) : (
          <div
            className="cm-scroll"
            role="region"
            tabIndex={0}
            aria-label="Variant stock"
          >
            <table>
              <thead>
                <tr>
                  {[
                    'Product / SKU',
                    'Pack',
                    'Price',
                    'Physical',
                    'Reserved',
                    'Available',
                    'Status',
                    'Actions',
                  ].map(h => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(row => {
                  const p = products.get(row.productId)!
                  return (
                    <tr key={row.id}>
                      <th scope="row">
                        {p.name}
                        <small>{row.sku}</small>
                      </th>
                      <td>
                        {row.packLabel} · {row.capacityMl} ml
                        <small>
                          {row.packedWeightGrams === null
                            ? 'Weight unknown'
                            : row.packedWeightGrams + ' g packed'}
                        </small>
                        {movements && (
                          <small>
                            {row.unitLengthMm &&
                            row.unitWidthMm &&
                            row.unitHeightMm
                              ? [
                                  row.unitLengthMm,
                                  row.unitWidthMm,
                                  row.unitHeightMm,
                                ].join(' x ') + ' mm'
                              : 'Dimensions incomplete'}
                          </small>
                        )}
                      </td>
                      <td>{formatINR(row.pricePaise)}</td>
                      <td>{row.physical}</td>
                      <td>{row.reserved}</td>
                      <td>
                        <b>{row.available}</b>
                        <small>Alert ≤ {row.threshold}</small>
                      </td>
                      <td>
                        <span data-status={stockLabel(row)}>
                          {stockLabel(row)}
                        </span>
                        <small>
                          {p.status === 'Archived'
                            ? 'Archived'
                            : row.active
                              ? 'Enabled'
                              : 'Disabled'}
                        </small>
                      </td>
                      <td>
                        {p.status === 'Archived' ? (
                          'Read only'
                        ) : (
                          <div
                            className="cm-actions"
                            role="group"
                            aria-label={row.sku}
                          >
                            <button
                              onClick={() =>
                                edit({ kind: 'variant', row, productId: p.id })
                              }
                            >
                              Edit
                            </button>
                            <button
                              onClick={() => edit({ kind: 'adjust', row })}
                            >
                              Adjust
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel title="Movement history" aside="Filtered variants · Newest first">
        {movements && (
          <footer>
            <button disabled={page === 1} onClick={() => go(page - 1)}>
              Previous
            </button>
            Adjustment page {page}
            <button
              disabled={ledger?.length !== 25}
              onClick={() => go(page + 1)}
            >
              Next
            </button>
          </footer>
        )}
        {movements && !ledger ? (
          ledger === null ? (
            <p role="alert">History unavailable. Refresh inventory to retry.</p>
          ) : (
            <p role="status">Loading history...</p>
          )
        ) : !history.length ? (
          <p>No matching adjustments on this page.</p>
        ) : (
          <div
            className="cm-scroll"
            role="region"
            aria-label="Stock movements"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  {[
                    'Time / actor',
                    'SKU at change',
                    'Operation',
                    'Physical',
                    'Reserved',
                    'Reason',
                    'Movement ID',
                  ].map(h => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {history.map(entry => (
                  <tr key={entry.id}>
                    <td>
                      <time dateTime={new Date(entry.at).toISOString()}>
                        {new Date(entry.at).toLocaleString('en-IN')}
                      </time>
                      <small>{entry.actor}</small>
                    </td>
                    <th scope="row">{entry.sku}</th>
                    <td>
                      {entry.operation} ({entry.after > entry.before ? '+' : ''}
                      {entry.after - entry.before})
                    </td>
                    <td>
                      {entry.before} → {entry.after}
                    </td>
                    <td>{entry.reserved}</td>
                    <td>{entry.reason}</td>
                    <td>
                      <code>{entry.id}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
