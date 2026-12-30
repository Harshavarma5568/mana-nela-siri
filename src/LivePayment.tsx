import { useEffect, useState, useRef } from 'react'
import { ArrowRight, ShieldCheck, Link, Copy, Share2 } from 'lucide-react'
import {
  livePayment,
  PaymentIssue,
  type LiveMethod,
  type LiveSession,
} from './paymentApi'
import { methods, type Reservation, type Result } from './payment'
import { formatINR } from './currency'
import { sharedUrl } from './sharedPayment'

type Checkout = new (options: ReturnType<typeof checkoutOptions>) => {
  open(): void
  close(): void
  on(name: 'payment.failed', listener: () => void): void
}
interface GatewayWindow extends Window {
  Razorpay?: Checkout
}
// Desktop UPI can use the provider's QR flow. Keep the previous
// intent-only behavior for callers that have not opted in to QR.
export function checkoutMethods(
  methods: LiveMethod[],
  userAgent: string,
  enableUpiQr = false,
) {
  return enableUpiQr
    ? [...methods]
    : methods.filter(
        method =>
          method !== 'upi' || /Android.*Mobile|iPhone|iPod/i.test(userAgent),
      )
}
export function loadCheckout(): Promise<Checkout> {
  const host = window as GatewayWindow
  if (host.Razorpay) return Promise.resolve(host.Razorpay)
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const timeout = setTimeout(() => {
      script.remove()
      reject(new Error('Checkout unavailable'))
    }, 15000)
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.onload = () => {
      clearTimeout(timeout)
      if (host.Razorpay) resolve(host.Razorpay)
      else reject(new Error('Checkout unavailable'))
    }
    script.onerror = () => {
      clearTimeout(timeout)
      reject(new Error('Checkout unavailable'))
    }
    document.head.append(script)
  })
}

export function gatewayEvents(
  onResult: (value: unknown) => void,
  onClose: (state: 'cancelled' | 'failed') => void,
) {
  let finished = false
  let failed = false
  return {
    success(value: unknown) {
      if (finished) return
      finished = true
      onResult(value ?? null)
    },
    failure() {
      failed = true
    },
    dismiss() {
      if (finished) return
      finished = true
      onClose(failed ? 'failed' : 'cancelled')
    },
  }
}
export function checkoutOptions(
  order: Pick<Reservation, 'amountPaise' | 'currency'>,
  session: Pick<LiveSession, 'keyId' | 'gatewayOrderId' | 'until'> &
    (
      | { method: LiveMethod }
      | { method: 'checkout'; allowedMethods: LiveMethod[] }
    ),
  handler: (value: unknown) => void,
  ondismiss: () => void,
  enableUpiQr = false,
) {
  const { method } = session
  const allowed =
    session.method === 'checkout' ? session.allowedMethods : [session.method]
  if (!allowed.length) throw new Error('Payment unavailable')
  return {
    key: session.keyId,
    order_id: session.gatewayOrderId,
    amount: order.amountPaise,
    currency: order.currency,
    name: 'Mana Nela Siri',
    ...(enableUpiQr ? { theme: { color: '#775D38' } } : {}),
    timeout: Math.floor((session.until - Date.now()) / 1000),
    retry: { enabled: false },
    config: {
      display: {
        blocks: {
          selected: {
            name: method === 'checkout' ? 'Payment methods' : methods[method],
            instruments: allowed.map(method =>
              method === 'upi'
                ? {
                    method,
                    flows:
                      enableUpiQr || session.method === 'checkout'
                        ? ['intent', 'qr']
                        : ['intent'],
                  }
                : { method },
            ),
          },
        },
        sequence: ['block.selected'],
        preferences: { show_default_blocks: false },
      },
    },
    handler,
    modal: { ondismiss },
  }
}
const notices = {
  loading: 'Checking payment availability...',
  unavailable: 'Payment unavailable. Keep your order reference for support.',
  ready: 'Choose your payment method securely in Razorpay.',
  starting: 'Preparing secure checkout...',
  retry: 'Unable to start checkout. Retry the same request.',
  shared: 'Payment link ready. After payment, check the status here.',
  pending: 'Payment pending. Check status before taking any further action.',
  checking: 'Checking payment...',
  cancelled: 'Checkout cancelled. Check for a delayed payment.',
  failed: 'Payment failed. Check status before placing another order.',
  unknown:
    'Payment unverified. Check status or contact support. Do not pay again.',
  reconciliation:
    'Reconciliation required. Contact support and do not pay again.',
  expired:
    'Payment window expired. If debited, contact support before reordering.',
  confirmed: 'Payment verified and order confirmed.',
}
type State = keyof typeof notices
export function LivePayment({
  origin,
  order,
  expired,
  onConfirmed,
}: {
  origin: string
  order: Reservation
  expired: boolean
  onConfirmed: () => void
}) {
  const [api] = useState(() => livePayment(origin, order))
  const [available, setAvailable] = useState<LiveMethod[]>([])
  const [state, setState] = useState<State>('loading')
  const [session, setSession] = useState<LiveSession>()
  const [link, setLink] = useState('')
  const [shareNotice, setShareNotice] = useState('')
  const region = useRef<HTMLElement>(null)
  const controller = useRef<AbortController | null>(null)
  const gateway = useRef<InstanceType<Checkout> | null>(null)
  const busy = useRef(false)
  const confirmedCallback = useRef(onConfirmed)
  useEffect(() => {
    confirmedCallback.current = onConfirmed
  }, [onConfirmed])
  useEffect(() => {
    if (!link || !session) return
    const poll = new AbortController()
    const timer = window.setInterval(() => {
      if (busy.current || poll.signal.aborted) return
      busy.current = true
      void api
        .check(session, poll.signal)
        .then(result => {
          if (poll.signal.aborted) return
          if (result === 'confirmed') {
            setState(result)
            confirmedCallback.current()
          } else if (result === 'reconciliation' || result === 'expired') {
            setState(result)
            window.clearInterval(timer)
          }
        })
        .catch(() => {
          // The visible status button remains available after transient errors.
        })
        .finally(() => {
          busy.current = false
        })
    }, 5000)
    return () => {
      window.clearInterval(timer)
      poll.abort()
    }
  }, [api, link, session])
  useEffect(() => {
    const current = new AbortController()
    controller.current = current
    api
      .capabilities(current.signal)
      .then(list => {
        if (current.signal.aborted) return
        const options = checkoutMethods(list, navigator.userAgent, true)
        setAvailable(options)
        setState(options.length ? 'ready' : 'unavailable')
      })
      .catch(() => {
        if (!current.signal.aborted) setState('unavailable')
      })
    return () => {
      current.abort()
      gateway.current?.close()
    }
  }, [api])
  async function check(active: LiveSession, callback?: unknown) {
    const signal = controller.current!.signal
    if (busy.current || signal.aborted) return
    busy.current = true
    setState('checking')
    try {
      const result: Result = await api.check(active, signal, callback)
      if (signal.aborted) return
      setState(result)
      if (result === 'confirmed') onConfirmed()
    } catch (error) {
      if (!signal.aborted)
        setState(error instanceof PaymentIssue ? error.state : 'unknown')
    } finally {
      busy.current = false
    }
  }
  async function start() {
    const signal = controller.current!.signal
    if (
      busy.current ||
      expired ||
      session ||
      Date.now() >= order.until ||
      !available.length
    )
      return
    busy.current = true
    setState('starting')
    let opened = false
    try {
      const Checkout = await loadCheckout()
      signal.throwIfAborted()
      const active = await api.start('checkout', signal)
      signal.throwIfAborted()
      const dialog = region.current?.closest('dialog')
      if (!dialog || active.until - Date.now() < 1000)
        throw new PaymentIssue('expired')
      function restore() {
        gateway.current = null
        if (dialog?.isConnected && !dialog.open) dialog.showModal()
        busy.current = false
      }
      const events = gatewayEvents(
        value => {
          if (signal.aborted) return
          restore()
          void check(active, value)
        },
        outcome => {
          if (signal.aborted) return
          restore()
          setState(outcome)
        },
      )
      const instance = new Checkout(
        checkoutOptions(order, active, events.success, events.dismiss, true),
      )
      instance.on('payment.failed', events.failure)
      gateway.current = instance
      setSession(active)
      opened = true
      // Native modal dialogs make Razorpay's body-level iframe inert.
      dialog.close()
      try {
        instance.open()
      } catch {
        events.dismiss()
        setState('unknown')
      }
    } catch (error) {
      if (!signal.aborted)
        setState(error instanceof PaymentIssue ? error.state : 'retry')
    } finally {
      if (!opened) busy.current = false
    }
  }
  async function prepareShare() {
    const signal = controller.current!.signal
    if (
      busy.current ||
      expired ||
      session ||
      Date.now() >= order.until ||
      !available.length
    )
      return
    busy.current = true
    setState('starting')
    try {
      const active = await api.start('checkout', signal)
      const token = await api.share(active, signal)
      if (signal.aborted) return
      setLink(
        sharedUrl(window.location.origin, import.meta.env.BASE_URL, token),
      )
      setSession(active)
      setState('shared')
    } catch (error) {
      if (!signal.aborted)
        setState(error instanceof PaymentIssue ? error.state : 'retry')
    } finally {
      busy.current = false
    }
  }
  function copyLink() {
    if (Date.now() >= order.until || !link) return
    void navigator.clipboard?.writeText(link).then(
      () => setShareNotice('Payment link copied.'),
      () => setShareNotice('Select the link below to copy it.'),
    )
    if (!navigator.clipboard)
      setShareNotice('Select the link below to copy it.')
  }
  function shareLink() {
    if (Date.now() >= order.until || !link || !navigator.share) return
    void navigator
      .share({ title: 'Mana Nela Siri · Payment request', url: link })
      .catch(() => {
        setShareNotice('You can copy the link instead.')
      })
  }
  const closed = expired && !session
  const canChoose =
    !closed &&
    !session &&
    available.length > 0 &&
    (state === 'ready' || state === 'retry')

  return (
    <section ref={region} aria-label="Payment" className="mns-live-payment">
      <div className="mns-payment-total">
        <div>
          <span>Amount payable</span>
          <strong>{formatINR(order.amountPaise)}</strong>
        </div>
        <span className="mns-payment-secure">
          <ShieldCheck size={18} aria-hidden="true" />
          Secure checkout
        </span>
      </div>

      <p
        className="mns-payment-status"
        role="status"
        data-state={closed ? 'expired' : state}
      >
        {closed ? notices.expired : notices[state]}
      </p>

      {canChoose && (
        <button
          type="button"
          className="primary-button mns-payment-pay"
          onClick={() => void start()}
        >
          <span>
            {state === 'retry'
              ? 'Retry secure checkout'
              : 'Pay securely · ' + formatINR(order.amountPaise)}
          </span>
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      )}

      {canChoose && (
        <button
          type="button"
          className="mns-share-pay"
          onClick={() => void prepareShare()}
        >
          <Link size={18} aria-hidden="true" />
          <span>
            <strong>Share payment link</strong>
            <small>Let someone else pay for this order</small>
          </span>
        </button>
      )}

      {link &&
        !expired &&
        ['shared', 'pending', 'checking'].includes(state) && (
          <div className="mns-share-panel">
            <label>
              Payment link
              <input
                readOnly
                value={link}
                onFocus={event => event.currentTarget.select()}
              />
            </label>
            <div className="mns-share-actions">
              <button type="button" onClick={copyLink}>
                <Copy size={16} aria-hidden="true" /> Copy link
              </button>
              {typeof navigator.share === 'function' && (
                <button type="button" onClick={shareLink}>
                  <Share2 size={16} aria-hidden="true" /> Share link
                </button>
              )}
            </div>
            <p>
              Valid only while your stock reservation is active. Share only with
              someone you trust.
            </p>
            {['127.0.0.1', 'localhost', '[::1]'].includes(
              window.location.hostname,
            ) && (
              <p>
                Local test link: other devices cannot open it until the
                storefront is deployed.
              </p>
            )}
            <p role="status">{shareNotice}</p>
          </div>
        )}

      {session && state !== 'confirmed' && (
        <button
          type="button"
          className="text-button mns-payment-check"
          disabled={state === 'checking'}
          onClick={() => void check(session)}
        >
          Check payment status
        </button>
      )}

      <div className="mns-payment-footer">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>Secure payment via Razorpay</span>
      </div>
      <p className="mns-payment-help">
        Keep your order reference. Closing checkout or refreshing loses guest
        access. If debited, check payment status or contact support before
        paying again.
      </p>
    </section>
  )
}
