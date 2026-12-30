import { useEffect, useRef, useState } from 'react'
import { ShieldCheck, ArrowRight } from 'lucide-react'
import { formatINR } from './currency'
import { checkoutOptions, gatewayEvents, loadCheckout } from './LivePayment'
import { readShared, type SharedStatus } from './sharedPayment'

export default function SharedCheckout({
  origin,
  token,
}: {
  origin: string
  token: string
}) {
  const [status, setStatus] = useState<SharedStatus>()
  const [message, setMessage] = useState('Checking secure payment link…')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const [attempted, setAttempted] = useState(false)
  const work = useRef<AbortController>(null)
  const gateway =
    useRef<InstanceType<Awaited<ReturnType<typeof loadCheckout>>>>(null)
  const running = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    work.current = controller
    void readShared(origin, token, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) {
          setStatus(value)
          setMessage('')
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setMessage('This payment link is invalid, expired or unavailable.')
      })
    return () => {
      controller.abort()
      gateway.current?.close()
    }
  }, [origin, token])

  async function pay() {
    const signal = work.current?.signal
    if (
      !signal ||
      signal.aborted ||
      running.current ||
      attempted ||
      status?.status !== 'ready' ||
      Date.now() >= status.until
    )
      return
    running.current = true
    setBusy(true)
    setMessage('Preparing Razorpay checkout…')
    try {
      const Checkout = await loadCheckout()
      const fresh = await readShared(origin, token, signal)
      signal.throwIfAborted()
      setStatus(fresh)
      if (fresh.status !== 'ready') {
        setMessage('')
        return
      }
      if (
        fresh.gatewayOrderId !== status.gatewayOrderId ||
        fresh.amountPaise !== status.amountPaise ||
        fresh.until - Date.now() < 1000
      )
        throw Error('Payment details changed')
      const events = gatewayEvents(
        value => {
          if (signal.aborted) return
          gateway.current = null
          setMessage('Verifying payment…')
          void readShared(origin, token, signal, value)
            .then(result => {
              if (!signal.aborted) {
                setStatus(result)
                setMessage('')
              }
            })
            .catch(() => {
              if (!signal.aborted)
                setMessage(
                  'Payment unverified. If debited, contact the person who shared this link. Do not pay again.',
                )
            })
            .finally(() => {
              if (!signal.aborted) setBusy(false)
            })
        },
        () => {
          if (!signal.aborted) {
            gateway.current = null
            setBusy(false)
            setMessage(
              'Checkout closed. Check payment status before attempting another payment.',
            )
          }
        },
      )
      const instance = new Checkout(
        checkoutOptions(
          fresh,
          {
            ...fresh,
            method: 'checkout',
          },
          events.success,
          events.dismiss,
          true,
        ),
      )
      gateway.current = instance
      instance.on('payment.failed', events.failure)
      setAttempted(true)
      setMessage('')
      instance.open()
    } catch {
      if (!signal.aborted) {
        setMessage('Unable to complete checkout. If debited, do not pay again.')
        setBusy(false)
      }
    } finally {
      running.current = false
      if (!gateway.current && !signal.aborted) setBusy(false)
    }
  }

  async function check() {
    const signal = work.current?.signal
    if (!signal || signal.aborted || busy || running.current) return
    running.current = true
    setBusy(true)
    try {
      const result = await readShared(origin, token, signal)
      if (!signal.aborted) {
        setStatus(result)
        setMessage(
          result.status === 'ready'
            ? 'Payment not yet confirmed. If debited, do not pay again.'
            : '',
        )
      }
    } catch {
      if (!signal.aborted)
        setMessage(
          'Payment status unavailable. Contact the person who shared this link if debited.',
        )
    } finally {
      running.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  return (
    <main className="mns-shared-page">
      <section
        className="mns-shared-card mns-live-payment"
        aria-label="Shared payment"
      >
        <p className="mns-shared-brand">MANA NELA SIRI</p>
        <h1>Secure payment</h1>
        {status?.status === 'ready' && (
          <>
            <div className="mns-payment-total">
              <div>
                <span>Amount payable</span>
                <strong>{formatINR(status.amountPaise)}</strong>
              </div>
            </div>
            {status.keyId.startsWith('rzp_test_') && (
              <p>Test mode — no real payment.</p>
            )}
            <p>
              {now < status.until
                ? 'Time remaining: ' +
                  Math.ceil((status.until - now) / 1000) +
                  ' seconds'
                : 'Payment window expired.'}
            </p>
            {!attempted && (
              <button
                type="button"
                className="primary-button mns-payment-pay"
                disabled={busy || now >= status.until}
                onClick={() => void pay()}
              >
                Pay securely <ArrowRight size={18} aria-hidden="true" />
              </button>
            )}
          </>
        )}
        {status?.status === 'confirmed' && (
          <p className="mns-payment-status" data-state="confirmed">
            Payment verified and order confirmed. Thank you.
          </p>
        )}
        {status?.status === 'unavailable' && (
          <p className="mns-payment-status" data-state="unavailable">
            Payment unavailable. If debited, contact the person who shared this
            link.
          </p>
        )}
        {message && (
          <p role="status" className="mns-payment-status">
            {message}
          </p>
        )}
        {attempted && status?.status !== 'confirmed' && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => void check()}
          >
            Check payment status
          </button>
        )}
        <p className="mns-payment-footer">
          <ShieldCheck size={16} aria-hidden="true" /> Payment secured by
          Razorpay
        </p>
        <p className="mns-payment-help">
          This link permits payment only. Reopen the original shared link if you
          refresh this page.
        </p>
      </section>
    </main>
  )
}
