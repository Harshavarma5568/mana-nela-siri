import { useEffect, useState } from 'react'
import {
  readGuestOrder,
  readShipment,
  customerStages as stages,
  trackingSite,
  type GuestAccess,
  type Receipt,
  type Shipment,
} from './guestOrder'
import { formatINR } from './currency'
import { saveConfirmed } from './orderHistory'

export function guestAccess(origin: string, proof: string): GuestAccess {
  const endpoint =
    (path: string): GuestAccess['order'] =>
    async ({ orderNumber, proof }, signal) => {
      const response = await fetch(new URL('/api/orders/' + path, origin), {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal,
        headers: {
          Authorization: 'Bearer ' + proof,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ orderNumber }),
      })
      if (response.status === 404)
        return { success: false, code: 'UNAVAILABLE' }
      if (!response.ok) throw Error()
      return response.json()
    }
  return {
    proof,
    order: endpoint('confirmation'),
    shipment: endpoint('tracking'),
  }
}
export function LiveReceipt({
  onVerified,
  origin,
  receipt,
}: {
  origin: string
  onVerified: (confirmed: true) => void
  receipt: Receipt
}) {
  const [result, set] = useState<string | Shipment>('Checking order...')
  const [attempt, reload] = useState(0)
  const [saved, notify] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ])
    const access = guestAccess(origin, receipt.order.paymentToken ?? '')
    async function load() {
      const confirmation = await readGuestOrder(access, receipt, signal)
      if (confirmation !== 'confirmed')
        return 'Order confirmation ' + confirmation
      signal.throwIfAborted()
      onVerified(true)
      saveConfirmed(
        origin,
        receipt.order.orderNumber,
        access.proof,
        controller.signal,
      )
        .then(() => notify('Saved in My Orders on this browser.'))
        .catch(() => {
          if (!controller.signal.aborted)
            notify('Could not save on this device. Refresh tracking to retry.')
        })
      const shipment = await readShipment(access, receipt, signal)
      return typeof shipment === 'string' ? 'Tracking ' + shipment : shipment
    }
    load()
      .then(value => {
        if (!controller.signal.aborted) set(value)
      })
      .catch(() => {
        if (!controller.signal.aborted)
          set('Could not verify order or tracking.')
      })
    return () => controller.abort()
  }, [origin, receipt, attempt, onVerified])
  return (
    <section>
      <h3>Order and tracking</h3>
      <p>
        Shipping{' '}
        {receipt.review.shippingFeePaise === 0
          ? 'FREE'
          : formatINR(receipt.review.shippingFeePaise)}{' '}
        · Total {formatINR(receipt.review.totalPaise)}
      </p>
      {saved && (
        <p role="status">
          {saved} <a href="?orders">My Orders</a>
        </p>
      )}
      <p role="status">
        {typeof result === 'string' ? (
          result
        ) : (
          <>
            {stages[result.stage]} · Updated{' '}
            {new Date(result.updatedAt).toLocaleString()} (store updates)
            {result.consignment && (
              <>
                {' '}
                ·{' '}
                <a href={trackingSite} target="_blank" rel="noreferrer">
                  India Post
                </a>{' '}
                {result.consignment}
              </>
            )}
          </>
        )}
      </p>
      <button
        type="button"
        onClick={() => {
          set('Checking order...')
          reload(a => a + 1)
        }}
      >
        Refresh tracking
      </button>
    </section>
  )
}
