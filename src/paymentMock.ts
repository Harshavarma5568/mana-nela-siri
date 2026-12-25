import { guestOrderMock } from './guestOrderMock'
import type { Receipt } from './guestOrder'
import type { PaymentSource, Reservation, Method } from './payment'

export const scenarios = {
  pending: 'Still pending',
  authorized: 'Authorized only',
  captured: 'Capture confirmed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  late: 'Late capture',
  interrupted: 'Lost initiation response',
}
export type Scenario = keyof typeof scenarios

// The mock holds a single obligation. Retrying a lost response replays its identifiers.
export function paymentMock(order: Reservation) {
  let scenario: Scenario = 'pending'
  let attempt:
    | { key: string; method: Method; gatewayOrderId: string; reference: string }
    | undefined
  let lost = false
  let captured = false
  const iso = (time: number) => new Date(time).toISOString()
  function response() {
    if (!attempt) throw Error()
    return {
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      amountPaise: order.amountPaise,
      currency: order.currency,
      serverTime: iso(Date.now()),
      expiresAt: iso(order.expiresAt),
      reservationExpiresAt: iso(order.expiresAt),
      method: attempt.method,
      gatewayOrderId: attempt.gatewayOrderId,
      reference: attempt.reference,
      paymentStatus: 'PENDING',
      orderStatus: 'PENDING_PAYMENT',
      reconciliationStatus: 'CLEAR',
    }
  }
  const source: PaymentSource = {
    async initiate({ key, method, orderId }, signal) {
      await pause(signal)
      if (orderId !== order.orderId || Date.now() >= order.expiresAt)
        return { success: false }
      attempt ??= {
        key,
        method,
        gatewayOrderId: 'mock_' + crypto.randomUUID(),
        reference: crypto.randomUUID(),
      }
      if (key !== attempt.key || method !== attempt.method)
        return { success: false }
      if (scenario === 'interrupted' && !lost) {
        lost = true
        throw Error()
      }
      return { success: true, data: response() }
    },
    async status({ orderId, gatewayOrderId }, signal) {
      await pause(signal)
      if (
        orderId !== order.orderId ||
        gatewayOrderId !== attempt?.gatewayOrderId
      )
        return { success: false }
      const data = response()
      if (scenario === 'captured' || scenario === 'late') {
        Object.assign(data, {
          paymentStatus: 'CAPTURED',
          gatewayPaymentId: 'mock_capture',
          capturedAt: data.serverTime,
          orderStatus: 'CONFIRMED',
        })
        captured = scenario === 'captured' && Date.now() < order.expiresAt
        if (scenario === 'late')
          Object.assign(data, {
            reconciliationStatus: 'REQUIRED',
            orderStatus: 'EXPIRED',
            serverTime: iso(order.expiresAt + 1000),
            capturedAt: iso(order.expiresAt + 1000),
          })
      } else if (scenario !== 'interrupted')
        data.paymentStatus = scenario.toUpperCase()
      return { success: true, data }
    },
  }
  return {
    source,
    openGuest(receipt: Receipt) {
      if (!captured || receipt.order !== order) throw Error()
      return guestOrderMock(receipt)
    },
    setScenario(value: Scenario) {
      scenario = value
    },
  }
}
async function pause(signal: AbortSignal) {
  await new Promise<void>(resolve => setTimeout(resolve, 350))
  signal.throwIfAborted()
}
