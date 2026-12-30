import { LiveReceipt } from './LiveReceipt'
import { LuxuryOrderConfirmation } from './LuxuryOrderConfirmation'
import { LivePayment } from './LivePayment'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  checkout,
  apiCheckout,
  Conflict,
  ReviewError,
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
import {
  guestFromSaved,
  rememberAddress,
  type SavedAddress,
} from './savedAddress'

const fields = [
  ['customerName', 'Full name'],
  ['customerMobile', 'Mobile number'],
  ['house', 'House / Flat / Door number or description of an unnumbered home'],
  ['street', 'Street / Road / Building or rural approach'],
  ['locality', 'Area / Locality / Village'],
  ['landmark', 'Landmark (optional)'],
] as const

export default function GuestCheckout({
  city,
  state,
  expired,
  request,
  context,
  savedAddress,
  useSavedAddress,
  onAddressChanged,
  close,
}: {
  city: string
  state: string
  expired: boolean
  request: QuoteRequest
  context: CheckoutContext
  savedAddress: SavedAddress | null
  useSavedAddress: boolean
  onAddressChanged: (address: SavedAddress | null) => void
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
  const availableAddress = live
    ? guestFromSaved(savedAddress, request.pincode, city, state)
    : null
  const [remember, setRemember] = useState(false)
  const [saveNotice, setSaveNotice] = useState('')
  const [guest, setGuest] = useState<Guest>(
    () =>
      (useSavedAddress && availableAddress) || {
        customerName: '',
        customerMobile: '',
        house: '',
        street: '',
        locality: '',
        city,
        state,
      },
  )
  const [touched, setTouched] = useState<Partial<Record<keyof Guest, boolean>>>(
    {},
  )
  const invalidDetails = guestErrors(guest)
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
    const first = fields.find(([name]) => invalidDetails[name])
    if (first) {
      setTouched(previous => ({ ...previous, [first[0]]: true }))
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
        house: guest.house.trim(),
        street: guest.street.trim(),
        locality: guest.locality.trim(),
        city,
        state,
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
      // Save only after an explicitly opted-in, successful review. Never on
      // reserve/replay, failed validation, or in the fictional preview.
      if (live && !review && remember) {
        const saved = rememberAddress(context.origin, body, request.pincode)
        if (saved) {
          onAddressChanged(saved)
          setRemember(false)
          setSaveNotice('Delivery address saved on this device.')
        } else {
          setSaveNotice(
            'Address could not be saved on this device. You can still continue.',
          )
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return
      setConflict(error instanceof Conflict)
      if (error instanceof Conflict) reserveStarted.current = false
      setFailure(
        error instanceof Conflict || error instanceof ReviewError
          ? error.message
          : live
            ? review
              ? 'Reservation uncertain. Retry here to recover the same order. Do not refresh or start another checkout.'
              : 'Order review unavailable. Check your connection and retry. No stock was reserved.'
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
      className={
        confirmed && live ? 'guest-checkout lux-confirmed' : 'guest-checkout'
      }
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
        {confirmed
          ? 'Close order confirmation'
          : holdExpired
            ? 'Return to cart'
            : 'Back to bag'}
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
      {live && confirmed && receipt ? (
        <>
          <LuxuryOrderConfirmation
            receipt={receipt}
            destination={`${city}, ${state} - ${request.pincode}`}
          />
          <LiveReceipt
            origin={context.origin}
            receipt={receipt}
            onVerified={setConfirmed}
          />
        </>
      ) : !live && preview && receipt ? (
        <OrderDetails preview={preview} receipt={receipt} />
      ) : (
        <>
          <p>
            {services[choice.serviceId]} &middot; PIN code * {request.pincode}
          </p>
          <p>
            City / Town * {city} &middot; State * {state}
          </p>
          {!review && (
            <p>
              Shipping weight includes oil, tin and protective packaging. *
              Required. Change the PIN in your cart to update the destination.
            </p>
          )}
          <form
            className="mns-form"
            onSubmit={submit}
            autoComplete="off"
            noValidate
          >
            {!review ? (
              <>
                {availableAddress && (
                  <div className="mns-saved-address">
                    <strong>Saved delivery address</strong>
                    <span>
                      {availableAddress.city} &middot; {request.pincode}
                    </span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy || conflict}
                      onClick={() => {
                        setGuest(availableAddress)
                        setTouched({})
                      }}
                    >
                      Fill saved details
                    </button>
                  </div>
                )}
                {fields.map(([name, label]) => {
                  const error = touched[name] && invalidDetails[name]
                  return (
                    <label key={name} className="delivery-field">
                      {label}
                      {name !== 'landmark' && ' *'}
                      {name === 'locality' && choice.offices?.length ? (
                        <datalist id="postal-offices">
                          {choice.offices.map(o => (
                            <option key={o} value={o.split(', ')[0]}>
                              {o}
                            </option>
                          ))}
                        </datalist>
                      ) : null}
                      <input
                        list={
                          name === 'locality' ? 'postal-offices' : undefined
                        }
                        id={'guest-' + name}
                        value={guest[name] ?? ''}
                        type={name === 'customerMobile' ? 'tel' : 'text'}
                        inputMode={name === 'customerMobile' ? 'tel' : 'text'}
                        autoComplete={
                          name === 'customerMobile'
                            ? 'tel-national'
                            : name === 'customerName'
                              ? 'name'
                              : 'off'
                        }
                        required={name !== 'landmark'}
                        onBlur={() =>
                          setTouched(previous => ({
                            ...previous,
                            [name]: true,
                          }))
                        }
                        readOnly={busy || conflict}
                        aria-invalid={!!error}
                        aria-describedby={error ? 'error-' + name : undefined}
                        onChange={event => {
                          setGuest({ ...guest, [name]: event.target.value })
                        }}
                      />
                      {error && (
                        <span role="alert" id={'error-' + name}>
                          {error}
                        </span>
                      )}
                    </label>
                  )
                })}
                {live && (
                  <label className="mns-remember-address">
                    <input
                      type="checkbox"
                      aria-label="Remember this address on this device"
                      checked={remember}
                      disabled={busy || conflict}
                      onChange={event => setRemember(event.target.checked)}
                    />
                    <span className="mns-remember-copy">
                      <span className="mns-remember-title">
                        Remember this address on this device
                      </span>
                    </span>
                    <span className="mns-remember-switch" aria-hidden="true" />
                  </label>
                )}
              </>
            ) : (
              <>
                {!until && (
                  <p>
                    {guest.customerName} &middot; {guest.customerMobile}
                    <br />
                    {[guest.house, guest.street, guest.locality, guest.landmark]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                )}
                {review.items.map(item => (
                  <p key={item.productVariantId}>
                    {item.productName} &middot; {item.variantLabel} &times;{' '}
                    {item.quantity} &middot; {formatINR(item.lineTotalPaise)}
                    {review.productGstRateBps === 500 && (
                      <small>
                        {' '}
                        &middot; GST (5%){' '}
                        {formatINR(Math.floor((item.lineTotalPaise + 10) / 20))}
                      </small>
                    )}
                  </p>
                ))}
                <p>
                  Subtotal {formatINR(review.subtotalPaise)}
                  <br />
                  Shipping{' '}
                  {review.shippingFeePaise === 0
                    ? 'FREE'
                    : formatINR(review.shippingFeePaise)}
                  <br />
                  {review.productGstRateBps === 500 ? 'GST (5%)' : 'Tax'}{' '}
                  {formatINR(review.taxPaise)}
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
            {saveNotice && <p role="status">{saveNotice}</p>}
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
              <button
                className="primary-button"
                disabled={
                  busy || (!review && Object.keys(invalidDetails).length > 0)
                }
              >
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
