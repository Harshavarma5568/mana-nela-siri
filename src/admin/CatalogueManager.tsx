import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Panel, Notice } from './components'
import { CatalogueEditor, MoveButtons, type Editor } from './CatalogueEditor'
import {
  allowed,
  Conflict,
  InvalidEdit,
  statuses,
  type Command,
  type Snapshot,
} from './management'
import type { Fault, PreviewCatalogue } from './managementMock'
import './management.css'
import { Inventory } from './InventoryBoard'
import { InventoryEditor, type StockEditor } from './InventoryEditor'

const pageSize = 8
function Products({
  data,
  edit,
}: {
  data: Snapshot
  edit: (editor: Editor) => void
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const rows = data.products.filter(
    p =>
      (!category || p.categoryId === category) &&
      (!status || p.status === status) &&
      (p.name + ' ' + p.slug)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, pages - 1)
  return (
    <Panel title="Product catalogue" aside={rows.length + ' matching'}>
      <div className="cm-filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Product name or slug"
            value={query}
            onChange={event => {
              setPage(0)
              setQuery(event.target.value)
            }}
          />
        </label>
        <label>
          Category
          <select
            value={category}
            onChange={event => {
              setPage(0)
              setCategory(event.target.value)
            }}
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
          Status
          <select
            value={status}
            onChange={event => {
              setPage(0)
              setStatus(event.target.value)
            }}
          >
            <option value="">All statuses</option>
            {statuses.map(s => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      {!rows.length ? (
        <p role="status">No matching products.</p>
      ) : (
        <>
          <div
            className="cm-scroll"
            tabIndex={0}
            role="region"
            aria-label="Products"
          >
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows
                  .slice(current * pageSize, (current + 1) * pageSize)
                  .map(p => (
                    <tr key={p.id}>
                      <th scope="row">
                        <div className="cm-name">
                          {p.images[0] && (
                            <img alt="" src={p.images[0].imageUrl} />
                          )}
                          <div>
                            {p.name}
                            <small>
                              {p.slug} · {p.variantIds.length} variants
                            </small>
                          </div>
                        </div>
                      </th>
                      <td>
                        {data.categories.find(c => c.id === p.categoryId)?.name}
                      </td>
                      <td>
                        <span data-status={p.status}>{p.status}</span>
                      </td>
                      <td>
                        <div
                          className="cm-actions"
                          role="group"
                          aria-label={p.name}
                        >
                          {p.status === 'Archived' ? (
                            'Read only'
                          ) : (
                            <button
                              onClick={() =>
                                edit({ kind: 'product', product: p })
                              }
                            >
                              Edit
                            </button>
                          )}
                          {allowed(p.status).map(action => (
                            <button
                              key={action}
                              onClick={() =>
                                edit({ kind: 'status', product: p, action })
                              }
                            >
                              {action}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <footer>
            <button disabled={!current} onClick={() => setPage(current - 1)}>
              Previous
            </button>
            <span aria-live="polite">
              Page {current + 1} of {pages}
            </span>
            <button
              disabled={current + 1 === pages}
              onClick={() => setPage(current + 1)}
            >
              Next
            </button>
          </footer>
        </>
      )}
    </Panel>
  )
}

export function CatalogueManager({
  section,
  client,
  inventoryProduct,
  manageVariants,
}: {
  inventoryProduct: string
  manageVariants: (id: string) => void
  section: 'Products' | 'Categories' | 'Inventory'
  client: {
    request: PreviewCatalogue['request']
    simulate?: PreviewCatalogue['simulate']
    movements?: import('./ownerApi').OwnerApi['movements']
  }
}) {
  const [data, setData] = useState<Snapshot>()
  const [selectedProduct, setSelectedProduct] = useState(inventoryProduct)
  const [stockEditor, setStockEditor] = useState<StockEditor>()
  const [editor, setEditor] = useState<Editor>()
  const [fault, setFault] = useState<Fault>('Normal')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{
    message: string
    retry?: Command
    conflict?: boolean
  }>()
  const [notice, setNotice] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    client
      .request(null, controller.signal)
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted)
          setProblem({ message: 'Cannot load catalogue.' })
      })
    return () => {
      controller.abort()
      active.current?.abort()
    }
  }, [client])
  async function run(command?: Command, manage = false) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setProblem(undefined)
    setNotice('')
    try {
      if (command) {
        client.simulate?.(fault)
        setFault('Normal')
      }
      const result = await client.request(
        command && data ? { revision: data.revision, command } : null,
        controller.signal,
      )
      setData(result)
      setStockEditor(undefined)
      if (manage && command?.kind === 'product') {
        const saved = result.products.find(p => p.slug === command.value.slug)
        if (saved) manageVariants(saved.id)
      }
      setEditor(undefined)
      setNotice(
        !client.simulate
          ? command
            ? 'Saved.'
            : 'Catalogue refreshed.'
          : command
            ? 'Saved in the development preview.'
            : 'Latest preview loaded.',
      )
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof Conflict)
        setProblem({
          message:
            'Save conflict. Check for duplicate values or changed stock. Reload before editing again.',
          conflict: true,
        })
      else if (error instanceof InvalidEdit)
        setProblem({ message: error.message })
      else if (command)
        setProblem({
          message: 'Save unconfirmed. Retry unchanged or reload to verify.',
          retry: command,
        })
      else
        setProblem({
          message: 'Unable to load the latest catalogue.',
          conflict: true,
        })
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  function stock(next?: StockEditor) {
    setProblem(undefined)
    setNotice('')
    setStockEditor(next)
  }
  function edit(next?: Editor) {
    setProblem(undefined)
    setNotice('')
    setEditor(next)
  }
  if (!data)
    return problem ? (
      <Notice
        title="Catalogue unavailable"
        description={problem.message}
        action="Retry"
        onAction={() => void run()}
        error
      />
    ) : (
      <p role="status">Loading catalogue…</p>
    )
  const inventory = section === 'Inventory'
  const products = section === 'Products'
  const feedback = problem ? (
    <div role="alert">
      {problem.message}
      {problem.conflict ? (
        <button type="button" onClick={() => void run()}>
          Discard edits and reload
        </button>
      ) : (
        problem.retry &&
        !editor &&
        !stockEditor && (
          <button type="button" onClick={() => void run(problem.retry)}>
            Retry last request
          </button>
        )
      )}
    </div>
  ) : null
  return (
    <div className="cm">
      <div className="oa-heading">
        <h1>{section}</h1>
        {inventory ? (
          <button
            className="cm-primary"
            disabled={busy || !data.products.some(p => p.status !== 'Archived')}
            onClick={() =>
              stock({ kind: 'variant', productId: selectedProduct })
            }
          >
            <Plus size={16} aria-hidden="true" />
            Add variant
          </button>
        ) : (
          <button
            className="cm-primary"
            disabled={busy || (products && !data.categories.length)}
            onClick={() =>
              edit(products ? { kind: 'product' } : { kind: 'category' })
            }
          >
            <Plus size={16} aria-hidden="true" />
            {products ? 'Add product' : 'Add category'}
          </button>
        )}
      </div>
      {!client.simulate ? (
        <button disabled={busy} onClick={() => void run()}>
          Refresh
        </button>
      ) : (
        <div className="cm-context">
          <p>
            Preview only. Changes reset when you leave the owner session or
            refresh.
          </p>
          <label>
            Next save
            <select
              disabled={busy}
              value={fault}
              onChange={event => setFault(event.target.value as Fault)}
            >
              {['Normal', 'Conflict', 'Error'].map(f => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!editor && !stockEditor && feedback}
      <p role="status">{busy ? 'Updating…' : notice}</p>
      {inventory ? (
        <Inventory
          key={data.revision}
          movements={client.movements}
          data={data}
          product={selectedProduct}
          setProduct={setSelectedProduct}
          edit={stock}
        />
      ) : products ? (
        data.categories.length ? (
          <Products data={data} edit={edit} />
        ) : (
          <Notice
            title="Create a category first"
            description="Open Categories to add the first category."
          />
        )
      ) : (
        <Panel
          title="Category order"
          aside="Hide categories to retain their history"
        >
          {!data.categories.length && <p>No categories yet.</p>}
          {data.categories.map((c, index) => (
            <div key={c.id} className="cm-category">
              <div>
                <strong>{c.name}</strong>
                <small>
                  {c.slug} ·{' '}
                  {data.products.filter(p => p.categoryId === c.id).length}{' '}
                  products · {c.visible ? 'Visible' : 'Hidden'}
                </small>
              </div>
              <div className="cm-actions">
                {!client.simulate && (
                  <button
                    disabled={
                      busy || data.products.some(p => p.categoryId === c.id)
                    }
                    onClick={() => {
                      if (window.confirm('Archive ' + c.name + '?'))
                        void run({ kind: 'archiveCategory', id: c.id })
                    }}
                  >
                    Archive
                  </button>
                )}
                <MoveButtons
                  name={c.name}
                  index={index}
                  count={data.categories.length}
                  move={direction =>
                    void run({ kind: 'move', id: c.id, direction })
                  }
                />
                <button
                  disabled={busy}
                  onClick={() => edit({ kind: 'category', category: c })}
                >
                  Edit
                </button>
              </div>
            </div>
          ))}
        </Panel>
      )}
      {stockEditor && (
        <InventoryEditor
          editor={stockEditor}
          products={data.products}
          busy={busy}
          retry={!!problem?.retry}
          feedback={feedback}
          close={() => stock()}
          save={command => void run(command)}
        />
      )}
      {editor && (
        <CatalogueEditor
          live={!client.simulate}
          data={data}
          editor={editor}
          close={() => edit()}
          save={(command, manage) => void run(command, manage)}
          retry={!!problem?.retry}
          busy={busy}
          feedback={feedback}
        />
      )}
    </div>
  )
}
