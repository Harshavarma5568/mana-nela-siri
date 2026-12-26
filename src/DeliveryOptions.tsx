import { lazy, Suspense, useEffect, useState } from 'react'
import { formatINR } from './currency'
import { validPin } from './delivery'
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
  const valid = validPin(pin)
  return (
    <section aria-label="Shipping" className="bag-shipping">
      <label>
        Delivery PIN
        <input
          inputMode="numeric"
          autoComplete="postal-code"
          value={pin}
          aria-invalid={!!pin && !valid}
          onChange={event => setPin(event.target.value)}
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
          origin={origin}
          prices={prices}
          key={JSON.stringify([pin, items, prices])}
          request={{ pincode: pin, items }}
          subtotal={subtotal}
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
  origin,
  prices,
  request,
  subtotal,
}: {
  request: QuoteRequest
  subtotal: number
} & BagContext) {
  const [guest, setGuest] = useState<ShippingChoice>()
  const [expires, setExpires] = useState(0)
  const [state, setState] = useState<State>('idle')
  const [selection, setSelection] = useState('')
  const [attempt, setAttempt] = useState(0)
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
        setState('expired')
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
        checkExpiry()
      } catch {
        if (!signal.aborted) setState('error')
      } finally {
        clearTimeout(timeout)
      }
    }
    void load()
    return () => {
      document.removeEventListener('visibilitychange', checkExpiry)
      controller.abort()
      clearTimeout(timer)
      clearTimeout(timeout)
    }
  }, [attempt, snapshot, origin])
  const options = typeof state === 'string' ? [] : state.options
  const selected = options.find(o => o.available && o.quoteId === selection)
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
              ? 'Could not check delivery.'
              : options.length && !options.some(o => o.available)
                ? 'No services available for this request.'
                : null}
      </div>
      {options.map(option => (
        <label key={option.serviceId}>
          <input
            type="radio"
            name="shipping"
            disabled={!option.available}
            checked={option.available && selection === option.quoteId}
            onChange={() => option.available && setSelection(option.quoteId)}
          />
          <span>
            {option.serviceId === 'standard' ? 'Standard' : 'Express'} &middot;{' '}
            {services[option.serviceId]} &middot;{' '}
            {option.available
              ? formatINR(option.shippingFeePaise)
              : 'Unavailable'}
          </span>
        </label>
      ))}
      {total !== null && (
        <strong>
          {live ? 'Estimated total:' : 'Simulated total:'}{' '}
          {Number.isSafeInteger(total) ? formatINR(total) : 'Unavailable'}
        </strong>
      )}
      <button
        type="button"
        className="text-button"
        disabled={state === 'loading'}
        onClick={() => {
          setSelection('')
          setState('loading')
          setAttempt(n => n + 1)
        }}
      >
        {state === 'idle'
          ? 'Check delivery'
          : state === 'loading'
            ? 'Checking...'
            : typeof state === 'object'
              ? 'Refresh shipping quote'
              : 'Retry'}
      </button>
      <button
        type="button"
        className="primary-button"
        disabled={!selected?.available || !Number.isSafeInteger(total)}
        onClick={() => {
          if (Date.now() >= expires) {
            setSelection('')
            setState('expired')
          } else if (selected?.available) setGuest(selected)
        }}
      >
        {live ? 'Continue to checkout' : 'Preview guest checkout'}
      </button>
      {guest && GuestCheckout && (
        <Suspense fallback={<p role="status">Opening preview...</p>}>
          <GuestCheckout
            expired={state === 'expired'}
            request={snapshot}
            context={{ origin, prices, choice: guest, deadline: expires }}
            close={() => {
              setGuest(undefined)
              setSelection('')
              setState('idle')
              setAttempt(0)
            }}
          />
        </Suspense>
      )}
    </>
  )
}
