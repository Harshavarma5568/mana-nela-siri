import { trackingSite } from '../guestOrder'
import { formatINR } from '../currency'
import { sequence, today } from './orders'
import { record, text } from './validation'
import './business.css'

export type Row = Record<string, unknown>
export type Save = (path: string, body: Row) => void
const money =
  /Paise$|^(paise|captured|gross|average|shipping|tax|captureActivity|allocatedRevenue|allocatedGoods|allocatedShipping|allocatedTax|processedRefundsByCapture|processedRefundsByObservation)$/
function label(key: string) {
  return key
    .replace(/Paise$/, '')
    .replace(/([A-Z])/g, ' $1')
    .trim()
}
export function Fields({
  value,
  name = '',
}: {
  value: unknown
  name?: string
}) {
  if (Array.isArray(value))
    return value.length ? (
      <ol>
        {value.map((item, i) => (
          <li key={i}>
            <Fields value={item} />
          </li>
        ))}
      </ol>
    ) : (
      <>No records</>
    )
  if (record(value))
    return (
      <dl>
        {Object.entries(value).map(([key, v]) => (
          <div key={key}>
            <dt>
              <strong>{label(key)}</strong>
            </dt>
            <dd>
              <Fields name={key} value={v} />
            </dd>
          </div>
        ))}
      </dl>
    )
  if (
    typeof value === 'number' &&
    money.test(name) &&
    Number.isSafeInteger(value) &&
    value >= 0
  )
    return <>{formatINR(value)}</>
  return (
    <>
      {value === null || value === ''
        ? '—'
        : typeof value === 'boolean'
          ? value
            ? 'Yes'
            : 'No'
          : String(value)}
    </>
  )
}
function nextStage(row: Row, revision: unknown) {
  const history = row.history
  if (
    !text(row.id) ||
    row.payment !== 'CAPTURED' ||
    row.reconciliation !== 'CLEAR' ||
    row.verified !== true ||
    !Number.isSafeInteger(revision) ||
    !Array.isArray(history) ||
    !history.length ||
    history.some((e, i) => !record(e) || e.stage !== sequence[i])
  )
    return
  return sequence[history.length]
}
export function advance(row: Row, revision: unknown, form: FormData) {
  const initial = nextStage(row, revision)
  const paired =
    form.has('confirmedPair') &&
    (initial === 'packing' || initial === 'in_transit')
  const stage = paired
    ? initial === 'packing'
      ? 'ready_for_dispatch'
      : 'delivered'
    : initial
  if (!stage) return
  const date = form.get('date')
  return {
    key: crypto.randomUUID(),
    revision,
    change: {
      kind: 'advance',
      id: row.id,
      stage,
      ...(paired ? { confirmedPair: true } : {}),
      date,
      note: form.get('note'),
      shipment:
        stage === 'dispatched'
          ? {
              number: form.get('number'),
              ...(form.get('booking')
                ? { bookingChargePaise: Number(form.get('booking')) }
                : {}),
              grams: Number(form.get('grams')),
              date,
            }
          : null,
      ...(stage === 'ready_for_dispatch'
        ? {
            parcel: Object.fromEntries(
              dimensions.map(k => [k, Number(form.get(k))]),
            ),
          }
        : {}),
    },
  }
}
const dimensions = ['packedWeightGrams', 'lengthMm', 'widthMm', 'heightMm']
export function Fulfil({
  row,
  revision,
  save,
}: {
  row: Row
  revision: unknown
  save: Save
}) {
  const initial = nextStage(row, revision)
  const next =
    initial === 'packing'
      ? 'ready_for_dispatch'
      : initial === 'in_transit'
        ? 'delivered'
        : initial
  const action =
    next === 'ready_for_dispatch'
      ? 'Mark as Packed'
      : next === 'dispatched'
        ? 'Confirm Dispatch'
        : 'Mark as Delivered'
  if (!next) return null
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        const body = advance(row, revision, new FormData(e.currentTarget))
        if (body) save('operations', body)
      }}
    >
      <h3>{action}</h3>
      {next === 'delivered' && (
        <a href={trackingSite} target="_blank" rel="noreferrer">
          Track Shipment
        </a>
      )}
      <label>
        Business date (IST)
        <input
          name="date"
          type="date"
          required
          max={today()}
          defaultValue={today()}
        />
      </label>
      {next === 'ready_for_dispatch' &&
        dimensions.map(k => (
          <label key={k}>
            {label(k)}
            <input
              required
              type="number"
              min="1"
              max={k === dimensions[0] ? 1000000 : 10000}
              name={k}
            />
          </label>
        ))}
      {next === 'dispatched' && (
        <>
          <label>
            India Post consignment number
            <input
              required
              name="number"
              pattern="[A-Za-z]{2}[0-9]{9}[Ii][Nn]"
              placeholder="AA123456789IN"
            />
          </label>
          <label>
            India Post charge in paise (optional, ₹1 = 100 paise)
            <input type="number" min="1" name="booking" />
          </label>
          <label>
            Confirm packed weight (g)
            <input type="number" required min="1" max="1000000" name="grams" />
          </label>
        </>
      )}
      <label>
        Manual update note
        <input required name="note" maxLength={500} pattern="[^<>]+" />
      </label>
      <label>
        <input type="checkbox" required name="confirmedPair" />{' '}
        {next === 'delivered'
          ? 'I confirmed transit and delivery with India Post or the recipient'
          : 'I verified this event'}
      </label>
      <button>{action}</button>
    </form>
  )
}
const settings = [
  'store',
  'business',
  'address',
  'email',
  'phone',
  'instagram',
  'youtube',
  'stock',
  'policy',
  'title',
  'description',
  'homepage',
]
export function PreferencesForm({
  data,
  revision,
  save,
}: {
  data: Row
  revision: unknown
  save: Save
}) {
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        save('settings', {
          revision,
          data: Object.fromEntries(new FormData(e.currentTarget)),
        })
      }}
    >
      <p>
        Homepage text, store name, contact details, social profiles and page
        metadata are public. Stock filters the inventory report. Policy notes
        are internal. Checkout rules are fixed by the server.
      </p>
      {settings.map(key => {
        const props = { name: key, defaultValue: String(data[key] ?? '') }
        return (
          <label key={key}>
            {label(key)}
            {key === 'stock' ? (
              <select {...props}>
                <option>All variants</option>
                <option>Low and out of stock</option>
              </select>
            ) : ['homepage', 'policy', 'description', 'address'].includes(
                key,
              ) ? (
              <textarea
                {...props}
                maxLength={
                  key === 'description' ? 320 : key === 'address' ? 500 : 2000
                }
              />
            ) : (
              <input
                {...props}
                type={
                  key === 'email'
                    ? 'email'
                    : ['youtube', 'instagram'].includes(key)
                      ? 'url'
                      : 'text'
                }
                required={['store', 'title', 'instagram', 'youtube'].includes(
                  key,
                )}
              />
            )}
          </label>
        )
      })}
      <button>Save settings</button>
    </form>
  )
}
