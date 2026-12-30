import { lazy, Suspense, useEffect, useState, useRef } from 'react'
import { formatINR } from './currency'
import { validPin } from './delivery'
import {
  forgetAddress,
  readSavedAddress,
  savedAddressKey,
  type SavedAddress,
} from './savedAddress'
import './savedAddress.css'
import {
  apiQuote,
  requestQuote,
  quoteLifetime,
  services,
  type Quote,
  type QuoteRequest,
  type ShippingChoice,
} from './shipping'

const preview =
  import.meta.env.DEV && import.meta.env.VITE_SHIPPING_MODE === 'mock'

const live = import.meta.env.VITE_COMMERCE_MODE === 'api'

const GuestCheckout =
  preview || live ? lazy(() => import('./GuestCheckout')) : null
type BagContext = { origin: string; prices: number[] }
export function Shipping({
  origin,
  prices,
  items,
  subtotal,
  blocked,
}: {
  items: QuoteRequest['items']
  subtotal: number | null
  blocked: boolean
} & BagContext) {
  const [pin, setPin] = useState('')
  const [savedAddress, setSavedAddress] = useState(() =>
    live ? readSavedAddress(origin) : null,
  )
  const [useSaved, setUseSaved] = useState(false)
  const [addressNotice, setAddressNotice] = useState('')
  useEffect(() => {
    if (!live) return
    const sync = () => {
      setSavedAddress(readSavedAddress(origin))
      setUseSaved(false)
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === savedAddressKey(origin)) sync()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('pageshow', sync)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pageshow', sync)
    }
  }, [origin])

  const valid = validPin(pin)
  const freeDelivery = subtotal !== null && subtotal > 100000
  return (
    <section aria-label="Shipping" className="bag-shipping">
      {subtotal !== null && (
        <div
          className={`mns-free-delivery ${
            subtotal > 100000 && !blocked ? 'is-unlocked' : ''
          }`}
        >
          <div className="mns-free-delivery-content" aria-live="polite">
            <span className="mns-delivery-icon" aria-hidden="true">
              <svg
                width="30"
                height="30"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M1 3h15v13H1z" />
                <path d="M16 8h4l3 4v4h-7z" />
                <circle cx="5.5" cy="18" r="2.5" />
                <circle cx="18.5" cy="18" r="2.5" />
              </svg>
            </span>
            <div className="mns-delivery-copy">
              <span className="mns-delivery-heading">
                {blocked
                  ? 'Free delivery offer'
                  : subtotal > 100000
                    ? 'Free delivery unlocked!'
                    : 'Unlock FREE DELIVERY'}
              </span>
              {blocked ? (
                <p>Resolve bag issues to check eligibility.</p>
              ) : subtotal <= 100000 ? (
                <p>
                  Add just{' '}
                  <strong key={subtotal} className="mns-delivery-amount">
                    {formatINR(100001 - subtotal)}
                  </strong>{' '}
                  more for free shipping on eligible services.
                </p>
              ) : (
                <p>
                  You reached the free shipping threshold. Check eligible
                  services below.
                </p>
              )}
            </div>
          </div>
          <div
            className="mns-delivery-track"
            role="progressbar"
            aria-label="Progress towards free delivery"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor(
              Math.max(0, Math.min(100, (subtotal / 100001) * 100)),
            )}
          >
            <div
              className="mns-delivery-fill"
              style={{
                width: `${Math.max(
                  0,
                  Math.min(100, (subtotal / 100001) * 100),
                )}%`,
              }}
            />
          </div>
          <div className="mns-delivery-labels">
            <span>
              {Math.floor(
                Math.max(0, Math.min(100, (subtotal / 100001) * 100)),
              )}
              % completed
            </span>
            <span>Free delivery</span>
          </div>
        </div>
      )}
      {live && savedAddress && (
        <div className="mns-saved-address" aria-label="Saved delivery address">
          <strong>Saved delivery address</strong>
          <span>
            {savedAddress.city}, {savedAddress.state} &middot;{' '}
            {savedAddress.pincode}
          </span>
          <div className="mns-address-actions">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setPin(savedAddress.pincode)
                setUseSaved(true)
                setAddressNotice('')
              }}
            >
              Use saved address
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                if (forgetAddress(origin)) {
                  setSavedAddress(null)
                  setUseSaved(false)
                  setAddressNotice('Saved address removed from this device.')
                } else
                  setAddressNotice(
                    'Could not remove the saved address. Check browser storage.',
                  )
              }}
            >
              Remove saved address
            </button>
          </div>
          {useSaved && (
            <small>
              Saved address selected. Check the available delivery service.
            </small>
          )}
        </div>
      )}
      {addressNotice && <small role="status">{addressNotice}</small>}
      <label>
        Delivery PIN
        <input
          inputMode="numeric"
          autoComplete="postal-code"
          placeholder="Enter your pincode"
          value={pin}
          aria-invalid={!!pin && !valid}
          onChange={event => {
            setPin(event.target.value)
            setUseSaved(false)
          }}
        />
      </label>
      {pin && !valid && (
        <p role="alert">Enter a six-digit PIN starting with 1 to 9.</p>
      )}
      {blocked || subtotal === null ? (
        <p role="status">Resolve bag issues before checking delivery.</p>
      ) : !preview && !live ? (
        <p role="status">
          Delivery checks are unavailable. Shipping has not been quoted.
        </p>
      ) : valid ? (
        <QuotePanel
          autoCheck={true}
          freeDelivery={freeDelivery}

          origin={origin}
          prices={prices}
          key={JSON.stringify([pin, items, prices])}
          request={{ pincode: pin, items }}
          subtotal={subtotal}
          savedAddress={savedAddress}
          useSavedAddress={useSaved}
          onAddressChanged={address => {
            setSavedAddress(address)
            setUseSaved(false)
          }}
        />
      ) : (
        <p>Enter a PIN to check delivery options.</p>
      )}
      {((!preview && !live) || blocked || !valid || subtotal === null) && (
        <button disabled className="primary-button">
          Checkout unavailable
        </button>
      )}
    </section>
  )
}

type State = 'idle' | 'loading' | 'error' | 'expired' | Quote
function QuotePanel({
  autoCheck,
  freeDelivery,

  origin,
  prices,
  request,
  subtotal,
  savedAddress,
  useSavedAddress,
  onAddressChanged,
}: {
  autoCheck: boolean
  freeDelivery: boolean

  request: QuoteRequest
  subtotal: number
  savedAddress: SavedAddress | null
  useSavedAddress: boolean
  onAddressChanged: (address: SavedAddress | null) => void
} & BagContext) {
  const [guest, setGuest] = useState<
    ShippingChoice & { city: string; state: string }
  >()
  const refreshOnExpiry = useRef(false)
  const [expires, setExpires] = useState(0)
  const [state, setState] = useState<State>(autoCheck ? 'loading' : 'idle')
  const [selection, setSelection] = useState('')
  const [attempt, setAttempt] = useState(autoCheck ? 1 : 0)
  // The parent keys this panel by destination and cart. Keep the request stable across renders.
  const [snapshot] = useState(request)
  useEffect(() => {
    if (!attempt) return
    const controller = new AbortController()
    const { signal } = controller
    const start = Date.now()
    const monotonicStart = performance.now()
    let deadline = Infinity
    function checkExpiry() {
      clearTimeout(timer)
      if (!Number.isFinite(deadline)) return
      const elapsed = Math.max(
        Date.now() - start,
        performance.now() - monotonicStart,
      )
      if (elapsed >= deadline) {
        setSelection('')
        if (refreshOnExpiry.current && !document.hidden) {
          // Refresh once per selection. Never replace a quote in an open checkout.
          refreshOnExpiry.current = false
          setState('loading')
          setAttempt(n => n + 1)
        } else setState('expired')
        return
      }
      timer = window.setTimeout(
        checkExpiry,
        Math.min(deadline - elapsed, 60000),
      )
    }
    document.addEventListener('visibilitychange', checkExpiry)
    let timer: number | undefined
    const timeout = window.setTimeout(() => {
      controller.abort()
      setState('error')
    }, 15000)
    async function load() {
      try {
        const source = live
          ? apiQuote(origin)
          : (await import('./shippingMock')).mockQuote
        const quote = await requestQuote(source, snapshot, signal)
        if (signal.aborted) return
        deadline = quoteLifetime(quote)
        setExpires(start + deadline)
        setState(quote)
        if (freeDelivery) {
          const freeOption = quote.options.find(
            option =>
              option.available &&
              option.serviceId === 'standard' &&
              option.shippingFeePaise === 0,
          )
          if (freeOption?.available) {
            setSelection(freeOption.quoteId)
          }
        }
        checkExpiry()
      } catch {
        if (!signal.aborted) setState('error')
      } finally {
        clearTimeout(timeout)
      }
    }
    // Coalesce quick quantity edits before the API persists a new quote.
    const pending = window.setTimeout(load, 250)
    return () => {
      clearTimeout(pending)
      document.removeEventListener('visibilitychange', checkExpiry)
      controller.abort()
      clearTimeout(timer)
      clearTimeout(timeout)
    }
  }, [attempt, snapshot, origin, freeDelivery])
  const options = typeof state === 'string' ? [] : state.options
  const selected = options.find(o => o.available && o.quoteId === selection)
  const hideShippingOptions =
    freeDelivery &&
    selected?.available === true &&
    selected.serviceId === 'standard' &&
    selected.shippingFeePaise === 0

  const total = selected?.available
    ? subtotal + selected.shippingFeePaise
    : null
  return (
    <>
      {!live && (
        <strong>
          Simulation only. No live rates or delivery confirmation.
        </strong>
      )}
      <div role="status">
        {state === 'loading'
          ? 'Checking delivery services...'
          : state === 'expired'
            ? 'Quote expired. Check again.'
            : state === 'error'
              ? 'Delivery check temporarily unavailable. Please retry.'
              : options.length && !options.some(o => o.available)
                ? (typeof state === 'object' && state.message) ||
                  'No services available for this request.'
                : null}
      </div>
      {!hideShippingOptions &&
        typeof state === 'object' &&
        !!state.offices?.length && (
          <details>
            <summary>Post offices for {snapshot.pincode}</summary>
            <ul>
              {state.offices.map((office, index) => (
                <li key={index}>{office}</li>
              ))}
            </ul>
          </details>
        )}
      {!hideShippingOptions &&
        options.map(option => (
          <label
            key={option.serviceId}
            className={`mns-shipping-card ${
              option.available && selection === option.quoteId
                ? 'is-selected'
                : ''
            } ${!option.available ? 'is-unavailable' : ''}`}
          >
            <input
              type="radio"
              name="shipping"
              disabled={!option.available}
              checked={option.available && selection === option.quoteId}
              onChange={() => {
                if (option.available) {
                  refreshOnExpiry.current = true
                  setSelection(option.quoteId)
                }
              }}
            />
            <span className="mns-shipping-icon" aria-hidden="true">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {option.serviceId === 'standard' ? (
                  <>
                    <path d="M1 3h15v13H1z" />
                    <path d="M16 8h4l3 4v4h-7z" />
                    <circle cx="5.5" cy="18" r="2.5" />
                    <circle cx="18.5" cy="18" r="2.5" />
                  </>
                ) : (
                  <path d="M13 2 3 14h9l-1 8 10-12h-9z" />
                )}
              </svg>
            </span>
            <span className="mns-shipping-copy">
              <span className="mns-shipping-name">
                {option.serviceId === 'standard' ? 'Standard' : 'Express'}
              </span>
              <span className="mns-shipping-service">
                {services[option.serviceId]}
              </span>
              {!option.available && (
                <span className="mns-shipping-reason">{option.reason}</span>
              )}
            </span>
            <span className="mns-shipping-price">
              {option.available
                ? option.shippingFeePaise === 0
                  ? 'FREE'
                  : formatINR(option.shippingFeePaise)
                : 'Unavailable'}
            </span>
            <span className="mns-shipping-check" aria-hidden="true">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m5 12 4 4L19 6" />
              </svg>
            </span>
          </label>
        ))}
      {total !== null && (
        <strong>
          {live ? 'Items + delivery (taxes at checkout):' : 'Simulated total:'}{' '}
          {Number.isSafeInteger(total) ? formatINR(total) : 'Unavailable'}
        </strong>
      )}
      {(state === 'error' || state === 'expired') && (
        <button
          type="button"
          className="text-button"

          onClick={() => {
            refreshOnExpiry.current = false
            setSelection('')
            setState('loading')
            setAttempt(n => n + 1)
          }}
        >
          Retry delivery check
        </button>
      )}
      <button
        type="button"
        className="primary-button"
        disabled={!selected?.available || !Number.isSafeInteger(total)}
        onClick={() => {
          refreshOnExpiry.current = false
          if (Date.now() >= expires) {
            setSelection('')
            setState('expired')
          } else if (selected?.available && typeof state !== 'string')
            setGuest({
              ...selected,
              city: state.city,
              state: state.state,
              offices: state.offices,
            })
        }}
      >
        {live ? 'Continue to checkout' : 'Preview guest checkout'}
      </button>
      {guest && GuestCheckout && (
        <Suspense fallback={<p role="status">Opening preview...</p>}>
          <GuestCheckout
            city={guest.city}
            state={guest.state}
            expired={state === 'expired'}
            request={snapshot}
            savedAddress={savedAddress}
            useSavedAddress={useSavedAddress}
            onAddressChanged={onAddressChanged}
            context={{ origin, prices, choice: guest, deadline: expires }}
            close={() => {
              setGuest(undefined)
              setSelection('')
              setState('loading')
              setAttempt(n => n + 1)
            }}
          />
        </Suspense>
      )}
    </>
  )
}
