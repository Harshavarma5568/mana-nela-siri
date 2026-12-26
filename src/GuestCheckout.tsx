import { LiveReceipt } from './LiveReceipt'
import { LivePayment } from './LivePayment'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  checkout,
  apiCheckout,
  Conflict,
  guestErrors,
  type CheckoutContext,
  type Guest,
  type Review,
} from './checkout'
import { OrderDetails } from './OrderDetails'
import type { GuestPreview } from './guestOrderMock'
import { PaymentPreview } from './PaymentPreview'
import type { Reservation } from './payment'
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
  const live = import.meta.env.VITE_COMMERCE_MODE === 'api'
  const [source] = useState(() =>
    live ? apiCheckout(context.origin) : mockCheckout(context),
  )
  const [now, setNow] = useState(Date.now)
  const reserveStarted = useRef(false)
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
  const [reservation, setReservation] = useState<Reservation>()
  const [preview, setPreview] = useState<GuestPreview>()
  const [checkReceipt, requestReceipt] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const until = reservation?.until
  const { choice } = context

  useEffect(() => {
    if (!until) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [until])

  const remainingSeconds = until
    ? Math.max(0, Math.ceil((until - now) / 1000))
    : 0

  const holdExpired = live && !!until && remainingSeconds === 0 && !confirmed
  const recovering = live && !!review && !!failure && !conflict && !reservation
  function closeSafely() {
    if (active.current) return
    if (live && reserveStarted.current && !reservation) return
    close()
  }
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
  }, [review, until, conflict, preview])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (active.current || busy || until || conflict || (expired && !recovering))
      return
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
      if (review && live) {
        if (attempt.current?.body !== JSON.stringify(body))
          throw new Error('Request changed')
        reserveStarted.current = true
      }

      const response = await checkout(
        source,
        body,
        context,
        review
          ? {
              kind: 'reserve',
              key: attempt.current!.key,
              review,
              recovery: recovering,
            }
          : { kind: 'review' },
        AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      )
      if (controller.signal.aborted) return
      if (response.reservation) {
        setNow(Date.now())
        setReservation({
          ...response.reservation,
          until: started + response.reservation.remaining,
        })
      } else if (attempt.current?.body !== JSON.stringify(body))
        attempt.current = {
          body: JSON.stringify(body),
          key: crypto.randomUUID(),
        }
      setReview(response.review)
    } catch (error) {
      if (controller.signal.aborted) return
      setConflict(error instanceof Conflict)
      if (error instanceof Conflict) reserveStarted.current = false
      setFailure(
        error instanceof Conflict
          ? error.message
          : live
            ? review
              ? 'Reservation uncertain. Retry here to recover the same order. Do not refresh or start another checkout.'
              : 'Could not verify checkout. Retry the same request.'
            : 'Could not verify the simulation. Please retry.',
      )
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const receipt = useMemo(
    () =>
      reservation && review
        ? { order: reservation, review, service: choice.serviceId }
        : null,
    [reservation, review, choice.serviceId],
  )
  return (
    <dialog
      ref={dialog}
      aria-labelledby="guest-title"
      className="guest-checkout"
      onCancel={event => {
        event.preventDefault()
        closeSafely()
      }}
    >
      <button
        type="button"
        className="text-button"
        onClick={closeSafely}
        disabled={
          busy || (live && reserveStarted.current && !reservation && !conflict)
        }
      >
        {holdExpired ? 'Return to cart' : 'Back to bag'}
      </button>
      <h2 id="guest-title" tabIndex={-1} ref={heading}>
        {confirmed
          ? 'Order confirmed'
          : holdExpired
            ? 'Reservation expired'
            : preview
              ? 'Order details'
              : until
                ? live
                  ? 'Stock reserved'
                  : 'Simulated reservation'
                : review
                  ? 'Review your order'
                  : 'Guest checkout'}
      </h2>
      <p>
        {live
          ? confirmed
            ? 'Payment received.'
            : 'Payment requires confirmation from the store.'
          : 'Development simulation only. Use fictional details. No order, stock hold or payment will be made.'}
      </p>
      {!live && preview && receipt ? (
        <OrderDetails preview={preview} receipt={receipt} />
      ) : (
        <>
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
                    aria-describedby={
                      errors[name] ? 'error-' + name : undefined
                    }
                    onChange={event => {
                      setGuest({ ...guest, [name]: event.target.value })
                      setErrors({ ...errors, [name]: undefined })
                    }}
                  />
                  {errors[name] && (
                    <span id={'error-' + name}>{errors[name]}</span>
                  )}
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
                <b>
                  {live ? 'Order total' : 'Simulated total'}{' '}
                  {formatINR(review.totalPaise)}
                </b>
                {!until && !busy && !conflict && !reserveStarted.current && (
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
            {failure && (!expired || recovering) && (
              <p role="alert">{failure}</p>
            )}
            {receipt ? (
              live ? (
                <section aria-label="Stock reservation">
                  <p>Order reference: {reservation?.orderNumber}</p>
                  {!confirmed && (
                    <p role="status">
                      {remainingSeconds > 0
                        ? `Stock hold: ${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`
                        : 'Stock reservation expired.'}
                    </p>
                  )}
                  {confirmed || checkReceipt ? (
                    <LiveReceipt
                      key={String(confirmed)}
                      origin={context.origin}
                      receipt={receipt}
                      onVerified={setConfirmed}
                    />
                  ) : (
                    <button type="button" onClick={() => requestReceipt(true)}>
                      Check order confirmation
                    </button>
                  )}
                  {!confirmed && (
                    <LivePayment
                      origin={context.origin}
                      order={receipt.order}
                      expired={holdExpired}
                      onConfirmed={() => setConfirmed(true)}
                    />
                  )}
                </section>
              ) : (
                <PaymentPreview receipt={receipt} onCapture={setPreview} />
              )
            ) : expired && !recovering ? (
              <p role="alert">
                Shipping quote expired. Return to your bag to check delivery
                again.
              </p>
            ) : conflict ? (
              <button
                className="primary-button"
                type="button"
                onClick={closeSafely}
              >
                Return to cart
              </button>
            ) : (
              <button className="primary-button" disabled={busy}>
                {busy
                  ? 'Checking...'
                  : recovering
                    ? 'Recover reservation'
                    : failure
                      ? 'Retry'
                      : review
                        ? live
                          ? 'Reserve stock'
                          : 'Simulate reservation'
                        : 'Review order'}
              </button>
            )}
          </form>
        </>
      )}
    </dialog>
  )
}
