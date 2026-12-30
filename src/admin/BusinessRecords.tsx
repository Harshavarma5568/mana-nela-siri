import { formatINR } from '../currency'
import { sequence } from './orders'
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
export function nextStage(row: Row, revision: unknown) {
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
  const paired = initial === 'packing' || initial === 'in_transit'
  const stage = paired
    ? initial === 'packing'
      ? 'ready_for_dispatch'
      : 'delivered'
    : initial
  if (!stage) return
  const number = String(form.get('number') ?? '')
    .trim()
    .toUpperCase()
  if (stage === 'dispatched' && !/^[A-Z]{2}[0-9]{9}IN$/.test(number)) return
  if (stage === 'delivered' && !form.has('deliveryConfirmed')) return
  const measured = dimensions.filter(k => form.get(k))
  if (measured.length && measured.length !== dimensions.length) return
  return {
    key: crypto.randomUUID(),
    revision,
    change: {
      kind: 'advance',
      id: row.id,
      stage,
      ...(paired ? { confirmedPair: true } : {}),
      ...(stage === 'delivered' ? { deliveryConfirmed: true } : {}),
      note: form.get('note') || 'Owner recorded ' + stage.replaceAll('_', ' '),
      shipment:
        stage === 'dispatched'
          ? {
              number,
              ...(form.get('booking')
                ? { bookingChargePaise: Number(form.get('booking')) }
                : {}),
            }
          : null,
      ...(stage === 'ready_for_dispatch' && measured.length
        ? {
            parcel: Object.fromEntries(
              dimensions.map(k => [k, Number(form.get(k))]),
            ),
          }
        : {}),
    },
  }
}
export const dimensions = [
  'packedWeightGrams',
  'lengthMm',
  'widthMm',
  'heightMm',
]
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
