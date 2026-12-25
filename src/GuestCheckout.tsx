import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  checkout,
  Conflict,
  guestErrors,
  type CheckoutContext,
  type Guest,
  type Review,
} from './checkout'
import { mockCheckout } from './checkoutMock'
import { formatINR } from './currency'
import { services, type QuoteRequest } from './shipping'

const fields = [
  ['customerName', 'Full name'],
  ['customerMobile', 'Mobile number'],
  ['addressLine1', 'Delivery address including city and state'],
  ['addressLine2', 'Address line 2 (optional)'],
  ['landmark', 'Landmark (optional)'],
] as const

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now)
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  const running = seconds > 0
  useEffect(() => {
    if (!running) return
    const tick = () => setNow(previous => Math.max(previous, Date.now()))
    const timer = setInterval(tick, 500)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [running])
  return seconds ? (
    <p>
      Simulated hold remaining{' '}
      <b role="timer">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </b>
    </p>
  ) : (
    <p role="alert">
      Simulated reservation expired. Return to your bag for a new quote.
    </p>
  )
}

export default function GuestCheckout({
  expired,
  request,
  context,
  close,
}: {
  expired: boolean
  request: QuoteRequest
  context: CheckoutContext
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const active = useRef<AbortController | null>(null)
  const [source] = useState(() => mockCheckout(context))
  const [guest, setGuest] = useState<Guest>({
    customerName: '',
    customerMobile: '',
    addressLine1: '',
  })
  const [errors, setErrors] = useState<ReturnType<typeof guestErrors>>({})
  const [review, setReview] = useState<Review>()
  const attempt = useRef<{ body: string; key: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [conflict, setConflict] = useState(false)
  const [until, setUntil] = useState<number>()
  const { choice } = context
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => {
      active.current?.abort()
      modal.close()
    }
  }, [])
  useEffect(() => {
    heading.current?.focus()
  }, [review, until, conflict])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (active.current || busy || until || conflict || expired) return
    const invalid = guestErrors(guest)
    setErrors(invalid)
    const first = fields.find(([name]) => invalid[name])
    if (first) {
      dialog.current
        ?.querySelector<HTMLInputElement>('#guest-' + first[0])
        ?.focus()
      return
    }
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setFailure('')
    const started = Date.now()
    try {
      const body = {
        ...request,
        customerName: guest.customerName.trim(),
        customerMobile: guest.customerMobile,
        addressLine1: guest.addressLine1.trim(),
        ...(guest.addressLine2?.trim()
          ? { addressLine2: guest.addressLine2.trim() }
          : {}),
        ...(guest.landmark?.trim() ? { landmark: guest.landmark.trim() } : {}),
        shippingQuoteId: choice.quoteId,
        shippingServiceId: choice.serviceId,
      }
      const response = await checkout(
        source,
        body,
        context,
        review
          ? { kind: 'reserve', key: attempt.current!.key, review }
          : { kind: 'review' },
        AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      )
      if (controller.signal.aborted) return
      if (response.reservation)
        setUntil(started + response.reservation.remaining)
      else if (attempt.current?.body !== JSON.stringify(body))
        attempt.current = {
          body: JSON.stringify(body),
          key: crypto.randomUUID(),
        }
      setReview(response.review)
    } catch (error) {
      if (controller.signal.aborted) return
      setConflict(error instanceof Conflict)
      setFailure(
        error instanceof Conflict
          ? error.message
          : 'Could not verify the simulation. Please retry.',
      )
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="guest-title"
      className="guest-checkout"
      onCancel={event => {
        event.preventDefault()
        close()
      }}
    >
      <button type="button" className="text-button" onClick={close}>
        Back to bag
      </button>
      <h2 id="guest-title" tabIndex={-1} ref={heading}>
        {until
          ? 'Simulated reservation'
          : review
            ? 'Review your order'
            : 'Guest checkout'}
      </h2>
      <p>
        Development simulation only. Use fictional details. No order, stock hold
        or payment will be made.
      </p>
      <p>
        {services[choice.serviceId]} &middot; PIN {request.pincode}
      </p>
      <form
        className="mns-form"
        onSubmit={submit}
        autoComplete="off"
        noValidate
      >
        {!review ? (
          fields.map(([name, label]) => (
            <label key={name} className="delivery-field">
              {label}
              <input
                id={'guest-' + name}
                value={guest[name] ?? ''}
                type={name === 'customerMobile' ? 'tel' : 'text'}
                inputMode={name === 'customerMobile' ? 'numeric' : 'text'}
                required={name !== 'addressLine2' && name !== 'landmark'}
                readOnly={busy || conflict}
                aria-invalid={!!errors[name]}
                aria-describedby={errors[name] ? 'error-' + name : undefined}
                onChange={event => {
                  setGuest({ ...guest, [name]: event.target.value })
                  setErrors({ ...errors, [name]: undefined })
                }}
              />
              {errors[name] && <span id={'error-' + name}>{errors[name]}</span>}
            </label>
          ))
        ) : (
          <>
            {!until && (
              <p>
                {guest.customerName} &middot; {guest.customerMobile}
                <br />
                {[guest.addressLine1, guest.addressLine2, guest.landmark]
                  .filter(Boolean)
                  .join(', ')}
              </p>
            )}
            {review.items.map(item => (
              <p key={item.productVariantId}>
                {item.productName} &middot; {item.variantLabel} &times;{' '}
                {item.quantity} &middot; {formatINR(item.lineTotalPaise)}
              </p>
            ))}
            <p>
              Subtotal {formatINR(review.subtotalPaise)}
              <br />
              Shipping {formatINR(review.shippingFeePaise)}
              <br />
              Tax {formatINR(review.taxPaise)}
            </p>
            <b>Simulated total {formatINR(review.totalPaise)}</b>
            {!until && !busy && !conflict && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setReview(undefined)
                  setFailure('')
                }}
              >
                Edit details
              </button>
            )}
          </>
        )}
        {failure && !expired && <p role="alert">{failure}</p>}
        {until ? (
          <Countdown until={until} />
        ) : expired ? (
          <p role="alert">
            Shipping quote expired. Return to your bag to check delivery again.
          </p>
        ) : conflict ? (
          <button
            className="primary-button"
            type="button"
            onClick={() => window.location.reload()}
          >
            Refresh bag
          </button>
        ) : (
          <button className="primary-button" disabled={busy}>
            {busy
              ? 'Checking...'
              : failure
                ? 'Retry'
                : review
                  ? 'Simulate reservation'
                  : 'Review order'}
          </button>
        )}
      </form>
    </dialog>
  )
}
