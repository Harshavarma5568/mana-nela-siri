import { useRef } from 'react'
import { formatINR } from '../currency'
import { services } from '../shipping'
import { stages, trackingSite } from '../guestOrder'
import {
  currentStage,
  nextStage,
  today,
  type Order,
  type Change,
} from './orders'
import { dispatchPin } from './tariffs'
import { Panel } from './components'

export function OrderView({
  order,
  back,
  submit,
  busy,
}: {
  order: Order
  back: () => void
  submit: (value: Change) => void
  busy: boolean
}) {
  const sheet = useRef<HTMLElement>(null)
  function print(mode: 'packing' | 'dispatch') {
    if (!sheet.current) return
    sheet.current.dataset.print = mode
    window.print()
  }
  const next = nextStage(order)
  const shipment = order.shipment
  const dispatch = next === 'dispatched'
  return (
    <>
      <div className="ops-tools">
        <button onClick={back} disabled={busy}>
          Back to orders
        </button>
        <button onClick={() => print('packing')}>Print packing slip</button>
        <button disabled={!shipment} onClick={() => print('dispatch')}>
          Print dispatch summary
        </button>
      </div>
      <div className="ops-columns">
        <article className="ops-sheet" ref={sheet}>
          <div className="print-title">
            <h2>
              Mana Nela Siri ·{' '}
              <span className="packing-title">Packing slip</span>
              <span className="dispatch-title">Dispatch summary</span>
            </h2>
            DEVELOPMENT SAMPLE · DO NOT SHIP
          </div>
          <Panel
            title={'Order ' + order.id}
            aside={order.date + ' · ' + order.time + ' IST'}
          >
            <p>
              <strong>Verified capture</strong> · {stages[currentStage(order)]}
            </p>
            <h3>Deliver to</h3>
            <address>
              {order.customer} · {order.phone}
              <br />
              {order.address} · {order.pin}
            </address>
            <h3>Purchased items</h3>
            {order.items.map(item => (
              <div className="ops-line" key={item.sku}>
                <div>
                  <strong>
                    {item.name} · {item.pack}
                  </strong>
                  <small>
                    {item.sku} · {item.units} × {formatINR(item.unitPaise)}
                  </small>
                </div>
                <b>{formatINR(item.units * item.unitPaise)}</b>
              </div>
            ))}
            <dl>
              {(
                [
                  [
                    'Subtotal',
                    order.totalPaise - order.shippingPaise - order.taxPaise,
                  ],
                  ['Shipping', order.shippingPaise],
                  ['Tax', order.taxPaise],
                  ['Paid total', order.totalPaise],
                ] as const
              ).map(([name, amount]) => (
                <div key={name} className="ops-line">
                  <dt>{name}</dt>
                  <dd>{formatINR(amount)}</dd>
                </div>
              ))}
            </dl>
            <h3>
              {services[order.service]} · Tariff v{order.version}
            </h3>
            <p>
              Autonagar Post Office, Hyderabad {dispatchPin} · Counter dispatch
            </p>
            {shipment && (
              <div className="ops-shipment">
                <b>{shipment.number}</b>
                <p>
                  {shipment.date} · {shipment.grams} g including packaging
                </p>
                <a
                  href={trackingSite}
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  target="_blank"
                >
                  India Post tracking (new tab)
                </a>
              </div>
            )}
          </Panel>
        </article>
        <div>
          <Panel title="Tracking history" aside="Simulated">
            <ol>
              {order.history.map(event => (
                <li key={event.stage}>
                  <strong>{stages[event.stage]}</strong> · {event.date}
                  <small>{event.note}</small>
                </li>
              ))}
            </ol>
            {next && (
              <form
                key={next}
                onSubmit={event => {
                  event.preventDefault()
                  const fields = new FormData(event.currentTarget)
                  const field = (key: string) =>
                    String(fields.get(key) ?? '').trim()
                  const date = field('date')
                  submit({
                    kind: 'advance',
                    id: order.id,
                    stage: next,
                    date,
                    note: field('note'),
                    shipment: dispatch
                      ? {
                          number: field('number').toUpperCase(),
                          grams: Number(field('grams')),
                          date,
                        }
                      : null,
                  })
                }}
              >
                <fieldset disabled={busy}>
                  <h3>Next · {stages[next]}</h3>
                  <label>
                    {dispatch ? 'Dispatch date' : 'Event date'} (IST)
                    <input
                      type="date"
                      name="date"
                      required
                      min={order.history[order.history.length - 1].date}
                      max={today()}
                      defaultValue={today()}
                    />
                  </label>
                  {dispatch && (
                    <>
                      <label>
                        India Post consignment number
                        <input
                          required
                          name="number"
                          pattern="[A-Za-z0-9]{8,32}"
                          title="8 to 32 letters or digits"
                        />
                      </label>
                      <label>
                        Measured parcel weight including packaging (g)
                        <input
                          name="grams"
                          required
                          type="number"
                          min="1"
                          step="1"
                        />
                      </label>
                    </>
                  )}
                  <label>
                    Source or handling note
                    <textarea
                      required
                      rows={2}
                      name="note"
                      placeholder="Use sample details only"
                    />
                  </label>
                  <label className="cm-check">
                    <input type="checkbox" required />I checked this sample
                    event
                  </label>
                  <button className="cm-primary">
                    {busy ? 'Saving…' : 'Mark ' + stages[next].toLowerCase()}
                  </button>
                </fieldset>
              </form>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}
