import { managedImage } from './managedImage'
import { useEffect, useState } from 'react'
import { formatINR } from './currency'
import { customerStages as stages, trackingSite } from './guestOrder'
import {
  forget,
  parseGrant,
  retrieve,
  savedOrders,
  storeGrant,
  type Grant,
} from './orderHistory'

// Consume the fragment before mounting the storefront or loading checkout scripts.
const incoming = location.hash.startsWith('#track=')
  ? location.hash.slice(7)
  : null
if (incoming !== null)
  history.replaceState(history.state, '', location.pathname + '?orders')

function OrderCard({
  origin,
  grant,
  remove,
}: {
  origin: string
  grant: Grant
  remove: () => void
}) {
  const [result, set] =
    useState<Awaited<ReturnType<typeof retrieve>>>('Loading order…')
  const [attempt, retry] = useState(0)
  const [notice, notify] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    retrieve(origin, grant, controller.signal)
      .then(value => {
        if (controller.signal.aborted) return
        set(value)
        if (
          typeof value !== 'string' &&
          incoming !== null &&
          parseGrant(incoming)?.token === grant.token
        ) {
          try {
            storeGrant(grant)
          } catch {
            notify('Cannot save on this device. Keep your private link.')
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          set('Could not load order. Please try again.')
      })
    return () => controller.abort()
  }, [origin, grant, attempt])
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        location.origin +
          location.pathname +
          '?orders#track=' +
          grant.orderNumber +
          ':' +
          grant.token,
      )
      notify('Private link copied. Anyone with it can view this order.')
    } catch {
      notify('Copy failed. Allow clipboard access and try again.')
    }
  }
  return (
    <article className="mns-order-card">
      <h2>{grant.orderNumber}</h2>
      {typeof result === 'string' ? (
        <p role="status">{result}</p>
      ) : (
        <>
          <p>Payment captured · {stages[result.status]}</p>
          <ul>
            {result.items.map((item, index) => (
              <li key={index}>
                {typeof item.image === 'string' &&
                  (/^\/optimized\/[\w-]+\.webp$/.test(item.image) ||
                    managedImage(item.image)) && (
                    <img
                      width="56"
                      height="56"
                      alt=""
                      src={
                        managedImage(item.image)
                          ? new URL(item.image, origin).href
                          : import.meta.env.BASE_URL + item.image.slice(1)
                      }
                    />
                  )}{' '}
                {item.productName} · {item.variantLabel} × {item.quantity} —{' '}
                {formatINR(item.lineTotalPaise)}
              </li>
            ))}
          </ul>
          <p>
            Subtotal {formatINR(result.subtotalPaise)} · Shipping{' '}
            {result.shippingFeePaise === 0
              ? 'FREE'
              : formatINR(result.shippingFeePaise)}{' '}
            · Tax {formatINR(result.taxPaise)}
          </p>
          <strong>Total paid {formatINR(result.totalPaise)}</strong>
          <h3>Store updates</h3>
          <ol>
            <li>
              {new Date(result.confirmedAt).toLocaleDateString('en-IN')} · Order
              Confirmed
            </li>
            {result.history
              .filter(e =>
                ['ready_for_dispatch', 'dispatched', 'delivered'].includes(
                  e.stage,
                ),
              )
              .map((event, index) => (
                <li key={index}>
                  {event.date} · {stages[event.stage]}
                </li>
              ))}
          </ol>
          {result.consignmentNumber && (
            <p>
              <a href={trackingSite} target="_blank" rel="noreferrer">
                Track Shipment with India Post
              </a>{' '}
              · {result.consignmentNumber}
            </p>
          )}
          <p>Anyone with the private link can view and save this order.</p>
          <button className="text-button" onClick={copy}>
            Copy private link
          </button>
          <p role="status">{notice}</p>
        </>
      )}
      <button
        className="text-button"
        onClick={() => {
          set('Loading order…')
          retry(n => n + 1)
        }}
      >
        Refresh
      </button>
      {' · '}
      <button className="text-button" onClick={remove}>
        Forget on this device
      </button>
    </article>
  )
}

function initialOrders() {
  try {
    const linked = incoming === null ? null : parseGrant(incoming)
    if (incoming !== null) return linked ? [linked] : null
    return savedOrders(localStorage)
  } catch {
    return null
  }
}

export function MyOrders({ origin }: { origin: string }) {
  const [orders, update] = useState(initialOrders)
  const [message, notify] = useState('')
  function remove(grant: Grant) {
    if (
      !window.confirm(
        'Remove access on this device? Keep a private link to return. The order and existing links will remain active.',
      )
    )
      return
    try {
      forget(localStorage, grant)
      update(current => current?.filter(item => item !== grant) ?? null)
    } catch {
      notify('Could not remove saved access. Check browser storage settings.')
    }
  }
  return (
    <section className="mns-page">
      <h1>My Orders</h1>
      <p>
        Access lasts up to 180 days after payment. Anyone using this browser can
        see saved orders.
      </p>
      {orders === null ? (
        <p role="alert">
          {incoming !== null
            ? 'Private link unavailable.'
            : 'Browser storage unavailable.'}
        </p>
      ) : orders.length === 0 ? (
        <p>
          No orders saved here. Open a private tracking link or return after
          checkout.
        </p>
      ) : (
        orders.map(grant => (
          <OrderCard
            key={grant.orderNumber}
            grant={grant}
            origin={origin}
            remove={() => remove(grant)}
          />
        ))
      )}
      <p role="alert">{message}</p>
    </section>
  )
}
