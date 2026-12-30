import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Product } from './management'
import type { InventoryCommand, StockRow, Operation } from './inventory'
import { defaultThreshold } from './inventory'
import { formatINR } from '../currency'

export type StockEditor =
  | { kind: 'variant'; row?: StockRow; productId: string }
  | { kind: 'adjust'; row: StockRow }

function AdjustmentFields({ row }: { row: StockRow }) {
  const [operation, setOperation] = useState<Operation>('Add')
  return (
    <>
      <p>
        {row.sku} · {row.physical} physical · {row.reserved} reserved ·{' '}
        {row.available} available
      </p>
      <label>
        Adjustment
        <select
          name="operation"
          value={operation}
          onChange={event => setOperation(event.target.value as Operation)}
        >
          <option>Add</option>
          <option>Reduce</option>
          <option>Correct</option>
        </select>
      </label>
      <label>
        {operation === 'Correct'
          ? 'New physical count (including reserved)'
          : operation === 'Add'
            ? 'Units to add'
            : 'Units to reduce'}
        <input
          required
          type="number"
          name="units"
          min={operation === 'Correct' ? row.reserved : 1}
          max={operation === 'Reduce' ? row.available : undefined}
        />
      </label>
      <label>
        Reason
        <textarea name="reason" required rows={3} />
      </label>
      <small>
        Recorded in the movement history. Do not enter customer information.
      </small>
    </>
  )
}

function VariantFields({
  editor,
  products,
}: {
  editor: Extract<StockEditor, { kind: 'variant' }>
  products: Product[]
}) {
  const { row } = editor
  const [price, setPrice] = useState(row?.pricePaise ?? 0)
  return (
    <>
      <label>
        Product
        <select
          required
          disabled={!!row}
          name="product"
          defaultValue={editor.productId}
        >
          <option value="">Choose product</option>
          {products
            .filter(p => p.status !== 'Archived')
            .map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
      <div className="cm-pair">
        <label>
          SKU
          <input name="sku" required defaultValue={row?.sku} />
        </label>
        <label>
          Pack label
          <input name="pack" required defaultValue={row?.packLabel} />
        </label>
        <label>
          Capacity (ml)
          <input
            type="number"
            name="capacity"
            min={1}
            required
            defaultValue={row?.capacityMl ?? ''}
          />
        </label>
        <label>
          Measured packed weight (g)
          <input
            type="number"
            name="weight"
            min={1}
            required
            defaultValue={row?.packedWeightGrams ?? ''}
          />
        </label>
        <label>
          Unit price (paise)
          <input
            type="number"
            name="price"
            required
            min={1}
            defaultValue={row?.pricePaise}
            onChange={e => setPrice(e.target.valueAsNumber)}
          />
          <small aria-live="polite">
            {price > 0 ? formatINR(price) : 'Enter whole paise'}
          </small>
        </label>
        {(['unitLengthMm', 'unitWidthMm', 'unitHeightMm'] as const).map(key => (
          <label key={key}>
            {key.slice(4, -2)} (mm)
            <input
              name={key}
              type="number"
              required
              min={1}
              max={10000}
              defaultValue={row?.[key] ?? ''}
            />
          </label>
        ))}
        <label>
          Low-stock threshold
          <input
            type="number"
            name="threshold"
            min={0}
            required
            defaultValue={row?.threshold ?? defaultThreshold}
          />
        </label>
      </div>
      <label className="cm-check">
        <input
          type="checkbox"
          name="active"
          defaultChecked={row?.active ?? false}
        />
        Enable variant
      </label>
      <small>
        Measure the oil, tin and protective packaging together. Stock is
        adjusted separately.
      </small>
    </>
  )
}

export function InventoryEditor({
  editor,
  products,
  save,
  busy,
  feedback,
  close,
  retry,
}: {
  editor: StockEditor
  products: Product[]
  save: (command: InventoryCommand) => void
  busy: boolean
  feedback: ReactNode
  close: () => void
  retry: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const attempt = useRef<{ body: string; key: string } | null>(null)
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby="stock-title"
      onCancel={event => {
        event.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onSubmit={event => {
          event.preventDefault()
          if (busy) return
          const fields = new FormData(event.currentTarget)
          const field = (name: string) => String(fields.get(name) ?? '').trim()
          if (editor.kind === 'adjust') {
            const adjustment = {
              variantId: editor.row.id,
              operation: field('operation') as Operation,
              units: Number(field('units')),
              reason: field('reason'),
            }
            const body = JSON.stringify(adjustment)
            if (attempt.current?.body !== body)
              attempt.current = { body, key: crypto.randomUUID() }
            save({ kind: 'adjust', ...adjustment, key: attempt.current.key })
          } else
            save({
              kind: 'variant',
              id: editor.row?.id,
              productId: editor.row?.productId ?? field('product'),
              value: {
                sku: field('sku'),
                packLabel: field('pack'),
                capacityMl: Number(field('capacity')),
                pricePaise: Number(field('price')),
                packedWeightGrams: Number(field('weight')),
                unitLengthMm: Number(field('unitLengthMm')),
                unitWidthMm: Number(field('unitWidthMm')),
                unitHeightMm: Number(field('unitHeightMm')),
                active: fields.has('active'),
                threshold: Number(field('threshold')),
              },
            })
        }}
      >
        <small>Inventory management</small>
        <h2 id="stock-title">
          {editor.kind === 'adjust'
            ? 'Adjust stock'
            : editor.row
              ? 'Edit variant'
              : 'Add variant'}
        </h2>
        <fieldset disabled={busy}>
          {editor.kind === 'adjust' ? (
            <AdjustmentFields row={editor.row} />
          ) : (
            <VariantFields editor={editor} products={products} />
          )}
        </fieldset>
        {feedback}
        <footer>
          <button disabled={busy} type="button" onClick={close}>
            Cancel
          </button>
          <button disabled={busy} className="cm-primary">
            {busy
              ? 'Saving…'
              : retry
                ? 'Retry save'
                : editor.kind === 'adjust'
                  ? 'Record adjustment'
                  : 'Save variant'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
