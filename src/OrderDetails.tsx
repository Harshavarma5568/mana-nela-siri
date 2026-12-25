import { useEffect, useState } from 'react'
import { formatINR } from './currency'
import { services } from './shipping'
import {
  readGuestOrder,
  readShipment,
  stages,
  trackingSite,
  type Receipt,
  type Shipment,
} from './guestOrder'
import { trackingFixtures, type GuestPreview } from './guestOrderMock'
import './orderDetails.css'

type Props = { receipt: Receipt; preview: GuestPreview }

const messages = {
  loading: 'Checking the simulated order...',
  pending: 'Confirmation is pending. Check again shortly.',
  unavailable: 'Order unavailable for this session.',
  error: 'Unable to verify this order.',
}
const trackingMessages = {
  loading: 'Checking simulated tracking...',
  pending: 'Waiting for a shipment update.',
  unavailable: 'Tracking is unavailable for this session.',
  error: 'Unable to load tracking.',
}

function useGuestRead<T>(
  props: Props,
  read: (
    access: GuestPreview['access'],
    receipt: Receipt,
    signal: AbortSignal,
  ) => Promise<T>,
) {
  const [result, setResult] = useState<T | 'loading' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const { preview, receipt } = props
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(10000),
    ])
    read(preview.access, receipt, signal)
      .then(value => {
        if (!signal.aborted) setResult(value)
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult('error')
      })
    return () => controller.abort()
  }, [preview, receipt, attempt, read])
  return {
    result,
    retry() {
      setResult('loading')
      setAttempt(n => n + 1)
    },
  }
}

function Tracking(props: Props) {
  const { result, retry } = useGuestRead<Shipment | 'pending' | 'unavailable'>(
    props,
    readShipment,
  )
  return (
    <section aria-labelledby="tracking-title">
      <h3 id="tracking-title">Delivery progress</h3>
      <label>
        Simulated tracking response
        <select
          onChange={event => {
            props.preview.select(event.target.value)
            retry()
          }}
        >
          {Object.entries(trackingFixtures).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {typeof result === 'string' ? (
        <p role="status">{trackingMessages[result]}</p>
      ) : (
        <>
          <p role="status">Mock status &middot; {stages[result.stage]}</p>
          <ol className="shipment-steps">
            {Object.entries(stages).map(([id, label]) => (
              <li
                key={id}
                aria-current={id === result.stage ? 'step' : undefined}
              >
                {label}
              </li>
            ))}
          </ol>
          <p>
            Fixture updated{' '}
            <time dateTime={new Date(result.updatedAt).toISOString()}>
              {new Date(result.updatedAt).toLocaleString('en-IN')}
            </time>
          </p>
          {result.consignment && (
            <>
              <p>
                India Post &middot; Sample consignment{' '}
                <b>{result.consignment}</b>
              </p>
              <p>
                Use a real consignment number on the{' '}
                <a
                  href={trackingSite}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                >
                  India Post Track 'N' Trace site (new tab)
                </a>
                .
              </p>
            </>
          )}
        </>
      )}
      <button
        className="text-button"
        type="button"
        disabled={result === 'loading'}
        onClick={retry}
      >
        {typeof result === 'string' ? 'Retry tracking' : 'Refresh tracking'}
      </button>
    </section>
  )
}

function PackingIllustration() {
  return (
    <figure>
      <div className="packing-scene" aria-hidden="true">
        <div className="packing-carton" />
        {['sesame-oil', 'sunflower-oil'].map(slug => (
          <img
            key={slug}
            alt=""
            src={import.meta.env.BASE_URL + 'optimized/' + slug + '.webp'}
          />
        ))}
        <div className="packing-front">
          <img src={import.meta.env.BASE_URL + 'optimized/logo.webp'} alt="" />
        </div>
      </div>
      <figcaption>
        Packaging illustration only. See delivery progress for status.
      </figcaption>
    </figure>
  )
}

export function OrderDetails(props: Props) {
  const { result, retry } = useGuestRead<
    'confirmed' | 'pending' | 'unavailable'
  >(props, readGuestOrder)
  if (result !== 'confirmed')
    return (
      <>
        <p role="status">{messages[result]}</p>
        <button
          type="button"
          className="text-button"
          onClick={retry}
          disabled={result === 'loading'}
        >
          Retry order
        </button>
      </>
    )
  const { order, review, service } = props.receipt
  return (
    <div className="order-preview">
      <p role="status">
        Simulated order confirmed
        <br />
        <b>{order.orderNumber}</b>
      </p>
      <PackingIllustration />
      <section aria-labelledby="receipt-title">
        <h3 id="receipt-title">Order summary</h3>
        <p>{services[service]} &middot; Simulated payment captured</p>
        <ul>
          {review.items.map(item => (
            <li key={item.productVariantId}>
              <span>
                {item.productName} &middot; {item.variantLabel}
                <br />
                {item.quantity} &times; {formatINR(item.unitPricePaise)}
              </span>
              <b>{formatINR(item.lineTotalPaise)}</b>
            </li>
          ))}
        </ul>
        <dl>
          {(
            [
              ['Subtotal', review.subtotalPaise],
              ['Shipping', review.shippingFeePaise],
              ['Tax', review.taxPaise],
              ['Total (INR)', review.totalPaise],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{formatINR(value)}</dd>
            </div>
          ))}
        </dl>
      </section>
      <Tracking {...props} />
    </div>
  )
}
