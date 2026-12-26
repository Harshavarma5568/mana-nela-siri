import { useEffect, useRef, useState } from 'react'
import { QrCode } from 'lucide-react'
import { formatINR } from './currency'
import {
  initiate,
  methods,
  verify,
  type Method,
  type Session,
  type Result,
} from './payment'
import type { Receipt } from './guestOrder'
import type { GuestPreview } from './guestOrderMock'
import { paymentMock, scenarios, type Scenario } from './paymentMock'

const notices = {
  idle: 'Choose a simulated method.',
  starting: 'Preparing a mock session...',
  pending: 'Pending. Check status before trying again.',
  verifying: 'Checking the simulated backend for capture...',
  cancelled: 'Cancelled. Check status for delayed payments.',
  failed: 'Payment failed. Check status before trying again.',
  expired: 'Payment window expired. Check for a late payment.',
  reconciliation: 'Reconciliation required. Do not pay again. No fulfilment.',
  confirmed: 'Capture verified. Checking order access.',
  error: 'Unable to verify the result. Retry the same attempt.',
}
type State = Result | 'idle' | 'starting' | 'verifying' | 'error'

export function PaymentPreview({
  receipt,
  onCapture,
}: {
  receipt: Receipt
  onCapture: (preview: GuestPreview) => void
}) {
  const { order } = receipt
  const [mock] = useState(() => paymentMock(order))
  const [method, setMethod] = useState<Method>('upi')
  const [state, setState] = useState<State>('idle')
  const [session, setSession] = useState<Session>()
  const [now, setNow] = useState(Date.now)
  const [clock] = useState(() => ({
    start: Date.now(),
    monotonic: performance.now(),
  }))
  const [copied, setCopied] = useState('')
  const key = useRef('')
  const active = useRef<AbortController | null>(null)
  const remaining = Math.max(0, Math.ceil((order.until - now) / 1000))
  const busy = state === 'starting' || state === 'verifying'
  const terminal = state === 'confirmed' || state === 'reconciliation'
  const [closed, setClosed] = useState(false)
  const expired = !remaining || closed || !!(session && now >= session.until)
  useEffect(() => () => active.current?.abort(), [])
  const running = !terminal && remaining > 0
  useEffect(() => {
    if (!running) return
    const tick = () =>
      setNow(previous =>
        Math.max(
          previous,
          Date.now(),
          clock.start + (performance.now() - clock.monotonic),
        ),
      )
    const timer = setInterval(tick, 500)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [running, clock])

  async function run() {
    if (active.current || busy || terminal || (!session && expired)) return
    const controller = new AbortController()
    active.current = controller
    setState(session ? 'verifying' : 'starting')
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ])
    try {
      if (session) {
        const outcome = await verify(mock.source, order, session, signal)
        if (!signal.aborted) {
          if (!expired && outcome === 'confirmed')
            onCapture(mock.openGuest(receipt))
          if (outcome === 'expired') setClosed(true)
          setState(
            expired && outcome === 'confirmed' ? 'reconciliation' : outcome,
          )
        }
      } else {
        key.current ||= crypto.randomUUID()
        const result = await initiate(
          mock.source,
          order,
          method,
          key.current,
          signal,
        )
        if (signal.aborted) return
        setSession(result)
        setState('pending')
      }
    } catch {
      if (!controller.signal.aborted) setState('error')
    } finally {
      active.current = null
    }
  }
  const link =
    session?.method === 'link'
      ? 'https://payment.invalid/preview/' + session.reference
      : null
  async function copy() {
    if (!link || !session || Date.now() >= session.until) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied('Copied the non-working preview link.')
    } catch {
      setCopied('Select the preview link to copy it manually.')
    }
  }
  const showSession =
    session &&
    !expired &&
    !terminal &&
    state !== 'failed' &&
    state !== 'cancelled'
  return (
    <section className="payment-preview" aria-labelledby="payment-title">
      <h3 id="payment-title">Razorpay payment simulation</h3>
      <p>No real payment. Never enter payment details here.</p>
      <p>
        {order.orderNumber} &middot; {formatINR(order.amountPaise)}{' '}
        {order.currency}
      </p>
      {!terminal &&
        (remaining ? (
          <p>
            Simulated hold remaining{' '}
            <b role="timer">
              {Math.floor(remaining / 60)}:
              {String(remaining % 60).padStart(2, '0')}
            </b>
          </p>
        ) : (
          <p role="alert">Simulated reservation expired.</p>
        ))}
      {!terminal && (
        <>
          <label>
            Payment method
            <select
              value={method}
              disabled={state !== 'idle' || expired}
              onChange={event => setMethod(event.target.value as Method)}
            >
              {Object.entries(methods).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Mock backend scenario
            <select
              disabled={busy}
              onChange={event =>
                mock.setScenario(event.target.value as Scenario)
              }
            >
              {Object.entries(scenarios).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {showSession &&
        (session.method === 'qr' ? (
          <p>
            <QrCode size={48} aria-hidden="true" /> Dynamic QR preview &middot;{' '}
            {session.reference.slice(0, 8)}. No scannable code.
          </p>
        ) : link ? (
          <>
            <p>Non-working preview link</p>
            <code>{link}</code>
            <button type="button" className="text-button" onClick={copy}>
              Copy preview link
            </button>
            <span role="status">{copied}</span>
          </>
        ) : (
          <p>Razorpay Checkout preview &middot; {methods[session.method]}</p>
        ))}
      <p role="status" aria-live="polite">
        {
          notices[
            expired && !terminal && !busy && state !== 'error'
              ? 'expired'
              : state
          ]
        }
      </p>
      {!terminal && (
        <button
          type="button"
          className="primary-button"
          disabled={busy || (!session && expired)}
          onClick={() => void run()}
        >
          {busy
            ? 'Checking...'
            : session
              ? 'Check payment status'
              : state === 'error'
                ? 'Retry initiation'
                : 'Start payment preview'}
        </button>
      )}
    </section>
  )
}
