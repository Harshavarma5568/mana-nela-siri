import { useEffect, useState, useRef } from 'react'
import {
  livePayment,
  PaymentIssue,
  type LiveMethod,
  type LiveSession,
} from './paymentApi'
import { methods, type Reservation, type Result } from './payment'
import { formatINR } from './currency'

type Checkout = new (options: ReturnType<typeof checkoutOptions>) => {
  open(): void
  close(): void
  on(name: 'payment.failed', listener: () => void): void
}
interface GatewayWindow extends Window {
  Razorpay?: Checkout
}
// Razorpay can turn desktop UPI into a QR payment. Offer mobile intent only.
export function checkoutMethods(methods: LiveMethod[], userAgent: string) {
  return methods.filter(
    method =>
      method !== 'upi' || /Android.*Mobile|iPhone|iPod/i.test(userAgent),
  )
}
function loadCheckout(): Promise<Checkout> {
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
  order: Reservation,
  session: LiveSession,
  handler: (value: unknown) => void,
  ondismiss: () => void,
) {
  const { method } = session
  return {
    key: session.keyId,
    order_id: session.gatewayOrderId,
    amount: order.amountPaise,
    currency: order.currency,
    name: 'Mana Nela Siri',
    timeout: Math.floor((session.until - Date.now()) / 1000),
    retry: { enabled: false },
    config: {
      display: {
        blocks: {
          selected: {
            name: methods[method],
            instruments: [
              method === 'upi' ? { method, flows: ['intent'] } : { method },
            ],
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
  ready: 'Choose a payment method.',
  starting: 'Preparing secure checkout...',
  retry: 'Unable to start checkout. Retry the same request.',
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
  const [selected, setSelected] = useState<LiveMethod>()
  const [session, setSession] = useState<LiveSession>()
  const region = useRef<HTMLElement>(null)
  const controller = useRef<AbortController | null>(null)
  const gateway = useRef<InstanceType<Checkout> | null>(null)
  const busy = useRef(false)
  useEffect(() => {
    const current = new AbortController()
    controller.current = current
    api
      .capabilities(current.signal)
      .then(list => {
        if (current.signal.aborted) return
        setAvailable(list)
        setState(list.length ? 'ready' : 'unavailable')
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
  async function start(method: LiveMethod) {
    const signal = controller.current!.signal
    if (busy.current || expired || session || Date.now() >= order.until) return
    busy.current = true
    setSelected(method)
    setState('starting')
    let opened = false
    try {
      const Checkout = await loadCheckout()
      signal.throwIfAborted()
      const active = await api.start(method, signal)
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
        checkoutOptions(order, active, events.success, events.dismiss),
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
  const closed = expired && !session
  return (
    <section ref={region} aria-label="Payment">
      <p>
        Closing checkout or refreshing loses guest access. Save your order
        reference. If debited, do not pay again.
      </p>
      <p role="status">{closed ? notices.expired : notices[state]}</p>
      {!closed &&
        (state === 'ready' || state === 'retry') &&
        available
          .filter(m => !selected || selected === m)
          .map(m => (
            <button
              key={m}
              type="button"
              className="primary-button"
              onClick={() => void start(m)}
            >
              {selected ? 'Retry ' : ''}
              {methods[m]} &middot; {formatINR(order.amountPaise)}
            </button>
          ))}
      {session && state !== 'confirmed' && (
        <button
          type="button"
          className="text-button"
          disabled={state === 'checking'}
          onClick={() => void check(session)}
        >
          Check payment status
        </button>
      )}
    </section>
  )
}
