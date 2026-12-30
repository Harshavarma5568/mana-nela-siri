import { useEffect, useRef, useState } from 'react'
import { trackingSite } from '../guestOrder'
import {
  advance,
  dimensions,
  Fields,
  nextStage,
  type Row,
  type Save,
} from './BusinessRecords'
import { record } from './validation'

const columns = ['New Orders', 'Packed', 'Dispatched', 'Delivered']
export function column(row: Row, revision: unknown) {
  const next = nextStage(row, revision)
  if (next === 'packing' || next === 'ready_for_dispatch') return 0
  if (next === 'dispatched') return 1
  if (next === 'in_transit' || next === 'delivered') return 2
  return Array.isArray(row.history) && row.history.at(-1)?.stage === 'delivered'
    ? 3
    : -1
}
type Props = {
  rows: Row[]
  revision: unknown
  save: Save
  open: (path: string) => void
  busy: boolean
}
export function OrderBoard({ rows, revision, save, open, busy }: Props) {
  const [drag, setDrag] = useState<Row>()
  const [selected, select] = useState<Row>()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (selected) dialog.current?.showModal()
  }, [selected])
  const lane = selected ? column(selected, revision) : -1
  function submit(row: Row, form: FormData) {
    const body = advance(row, revision, form)
    if (body && !busy) {
      dialog.current?.close()
      save('operations', body)
    }
  }
  function move(row: Row, details = false) {
    if (busy) return
    if (column(row, revision) === 0 && !details) submit(row, new FormData())
    else select(row)
  }
  return (
    <>
      <p>
        Drag an order to the next column or use its move button. Counts cover
        this page.
      </p>
      <div className="oa-board">
        {columns.map((name, i) => {
          const cards = rows.filter(row => column(row, revision) === i)
          const target = drag && !busy && column(drag, revision) + 1 === i
          return (
            <section
              key={name}
              aria-label={name}
              className={target ? 'oa-target' : ''}
              onDragOver={e => {
                if (target) e.preventDefault()
              }}
              onDrop={e => {
                e.preventDefault()
                if (target) move(drag)
                setDrag(undefined)
              }}
            >
              <h3>
                {name} &middot; {cards.length}
              </h3>
              {!cards.length && <p>No orders</p>}
              {cards.map(row => {
                const id = String(row.id)
                return (
                  <article
                    key={id}
                    draggable={!busy && i < 3}
                    onDragStart={e => {
                      if (e.target !== e.currentTarget || busy || i === 3)
                        return
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('application/x-order', 'move')
                      setDrag(row)
                    }}
                    onDragEnd={() => setDrag(undefined)}
                  >
                    <strong>{id}</strong>
                    <div>{String(row.customer)}</div>
                    <small>
                      {String(row.date)} &middot; {String(row.time)} IST
                    </small>
                    <div>
                      <Fields value={row.totalPaise} name="totalPaise" />
                    </div>
                    {record(row.shipment) && (
                      <a href={trackingSite} target="_blank" rel="noreferrer">
                        {String(row.shipment.number)}
                      </a>
                    )}
                    <details>
                      <summary>Order details</summary>
                      {/^[\w-]{1,128}$/.test(id) && (
                        <button onClick={() => open('orders/' + id)}>
                          Full order details
                        </button>
                      )}
                      <Fields value={row} />
                    </details>
                    {i === 0 && (
                      <button
                        className="oa-measure"
                        onClick={() => move(row, true)}
                      >
                        Pack with measurements
                      </button>
                    )}
                    {i < 3 && (
                      <button onClick={() => move(row)}>
                        Move to {columns[i + 1]}
                      </button>
                    )}
                  </article>
                )
              })}
            </section>
          )
        })}
      </div>
      <dialog
        ref={dialog}
        onClose={() => select(undefined)}
        aria-labelledby="move-title"
      >
        {selected && (
          <form
            onSubmit={e => {
              e.preventDefault()
              submit(selected, new FormData(e.currentTarget))
            }}
          >
            <h3 id="move-title">
              {String(selected.id)} &middot; Move to {columns[lane + 1]}
            </h3>
            {lane === 0 &&
              dimensions.map((key, i) => {
                const value = record(selected.parcel)
                  ? selected.parcel[key]
                  : null
                return (
                  <label key={key}>
                    {
                      [
                        'Packed weight (g)',
                        'Length (mm)',
                        'Width (mm)',
                        'Height (mm)',
                      ][i]
                    }
                    <input
                      name={key}
                      type="number"
                      min="1"
                      max={i === 0 ? 1000000 : 10000}
                      required
                      readOnly={typeof value === 'number'}
                      defaultValue={typeof value === 'number' ? value : ''}
                    />
                  </label>
                )
              })}
            {lane === 1 && (
              <>
                <label>
                  India Post tracking number
                  <input
                    name="number"
                    required
                    pattern="[A-Za-z]{2}[0-9]{9}[Ii][Nn]"
                    placeholder="AA123456789IN"
                  />
                </label>
                <label>
                  Booking charge in paise (optional)
                  <input
                    name="booking"
                    type="number"
                    min="1"
                    max="2147483647"
                  />
                </label>
              </>
            )}
            {lane === 2 && (
              <label>
                <input type="checkbox" name="deliveryConfirmed" required />I
                confirmed delivery with India Post or the recipient.
              </label>
            )}
            <label>
              Note (optional)
              <input name="note" maxLength={500} pattern="[^<>]+" />
            </label>
            <button>Confirm {columns[lane + 1]}</button>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          </form>
        )}
      </dialog>
    </>
  )
}
