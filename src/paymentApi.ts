import {
  envelope,
  initiate,
  type Reservation,
  type Result,
  type Session,
} from './payment'
import { timestamp } from './shipping'
import { shareTokenPattern } from './sharedPayment'

const supported = ['upi', 'card', 'netbanking'] as const
export type LiveMethod = (typeof supported)[number]
type LiveMode = LiveMethod | 'checkout'
export type LiveSession =
  | (Session<LiveMethod> & { keyId: string })
  | (Session<'checkout'> & { keyId: string; allowedMethods: LiveMethod[] })

function sameMethods(value: unknown, expected: readonly LiveMethod[]) {
  return (
    Array.isArray(value) &&
    value.length === expected.length &&
    expected.every((method, index) => value[index] === method)
  )
}

function checkoutReference(allowed: readonly LiveMethod[]) {
  const mask = supported.reduce(
    (sum, method, index) => sum + (allowed.includes(method) ? 2 ** index : 0),
    0,
  )
  return new RegExp('^p2_' + mask + '_[a-f0-9]{24}$')
}
function invalid(): never {
  throw new Error('Payment unavailable')
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value)
}
const paymentId = /^pay_[A-Za-z0-9]{1,120}$/
export class PaymentIssue extends Error {
  constructor(readonly state: Result | 'unavailable') {
    super('Payment could not be completed')
  }
}
export function livePayment(origin: string, order: Reservation) {
  const base = new URL(origin)
  if (
    base.origin !== origin.replace(/\/$/, '') ||
    !['http:', 'https:'].includes(base.protocol)
  )
    return invalid()
  const { orderId, paymentToken: token, paymentTokenExpiresAt: end } = order
  let attempt:
    { method: LiveMode; key: string; allowed: LiveMethod[] } | undefined
  async function call(path: string, signal: AbortSignal, body?: object) {
    if (
      !token ||
      !end ||
      !/^\d{13}\.[\w-]{43}$/.test(token) ||
      Number(token.split('.')[0]) !== end ||
      end <= order.serverTime ||
      Date.now() >= order.until + (end - order.expiresAt) ||
      !/^[\w-]{1,128}$/.test(orderId)
    )
      throw new PaymentIssue('unavailable')
    const timed = AbortSignal.any([signal, AbortSignal.timeout(15000)])
    timed.throwIfAborted()
    const res = await fetch(new URL('/api/payments/' + path, base), {
      method: body ? 'POST' : 'GET',
      headers: body
        ? {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token,
          }
        : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: timed,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    })
    const value: unknown = await res.json()
    timed.throwIfAborted()
    if (!record(value)) return invalid()
    if (res.status !== 200 || value.success !== true) {
      if (value.success === false) {
        switch (value.code) {
          case 'PAYMENT_NOT_CAPTURED':
            throw new PaymentIssue('pending')
          case 'RECONCILIATION_REQUIRED':
          case 'SESSION_CONFLICT':
          case 'ORDER_NOT_PAYABLE':
            throw new PaymentIssue('reconciliation')
          case 'VERIFICATION_REJECTED':
            throw new PaymentIssue('failed')
          case 'ACCESS_DENIED':
          case 'PAYMENTS_UNAVAILABLE':
          case 'METHOD_UNAVAILABLE':
            throw new PaymentIssue('unavailable')
        }
      }
      return invalid()
    }
    if (!record(value.data)) return invalid()
    return { success: true, data: value.data }
  }
  let enabled: LiveMethod[] = []
  return {
    async capabilities(signal: AbortSignal) {
      const { data } = await call('capabilities', signal)
      if (
        supported.some(m => typeof data[m] !== 'boolean') ||
        ['wallet', 'qr', 'link', 'cod', 'emi'].some(m => data[m] !== false)
      )
        return invalid()
      enabled = supported.filter(m => data[m])
      return enabled
    },
    async start(method: LiveMode, signal: AbortSignal): Promise<LiveSession> {
      const allowed = method === 'checkout' ? [...enabled] : [method]
      if (
        !allowed.length ||
        allowed.some(value => !enabled.includes(value)) ||
        (attempt &&
          (attempt.method !== method || !sameMethods(allowed, attempt.allowed)))
      )
        return invalid()
      attempt ??= { method, key: crypto.randomUUID(), allowed }
      let keyId = ''
      const session = await initiate<LiveMode>(
        {
          async initiate(body, s) {
            const response = await call('initiate', s, body)
            const { data } = response
            if (
              !matches(data.keyId, /^rzp_(test|live)_[A-Za-z0-9]{14}$/) ||
              !matches(data.gatewayOrderId, /^order_[A-Za-z0-9]{1,120}$/) ||
              !matches(
                data.reference,
                method === 'checkout'
                  ? checkoutReference(allowed)
                  : new RegExp('^p1_' + method + '_[a-f0-9]{24}$'),
              ) ||
              (method === 'checkout' &&
                !sameMethods(data.allowedMethods, allowed)) ||
              timestamp(data.expiresAt) !== order.expiresAt
            )
              return invalid()
            keyId = data.keyId
            return response
          },
          status: invalid,
        },
        order,
        method,
        attempt.key,
        signal,
      )
      if (Date.now() >= session.until) throw new PaymentIssue('expired')
      return method === 'checkout'
        ? { ...session, keyId, method, allowedMethods: [...allowed] }
        : { ...session, keyId, method }
    },
    async share(session: LiveSession, signal: AbortSignal) {
      if (session.method !== 'checkout' || Date.now() >= session.until)
        throw new PaymentIssue('expired')
      const { data } = await call('share', signal, {
        orderId,
        gatewayOrderId: session.gatewayOrderId,
      })
      if (
        !matches(data.token, shareTokenPattern) ||
        timestamp(data.expiresAt) !== session.expiresAt
      )
        return invalid()
      return data.token
    },
    async check(
      session: LiveSession,
      signal: AbortSignal,
      callback?: unknown,
    ): Promise<Result> {
      const { gatewayOrderId } = session
      let response
      if (callback !== undefined) {
        if (
          !record(callback) ||
          callback.razorpay_order_id !== gatewayOrderId ||
          !matches(callback.razorpay_payment_id, paymentId) ||
          !matches(callback.razorpay_signature, /^[a-f0-9]{64}$/i)
        )
          return invalid()
        response = await call('verify', signal, {
          orderId,
          razorpayOrderId: gatewayOrderId,
          razorpayPaymentId: callback.razorpay_payment_id,
          razorpaySignature: callback.razorpay_signature,
        })
      } else
        response = await call('status', signal, { orderId, gatewayOrderId })
      const { data, serverTime } = envelope(response, order)
      if (
        serverTime < session.serverTime ||
        data.reference !== session.reference ||
        data.method !== session.method ||
        (session.method === 'checkout' &&
          !sameMethods(data.allowedMethods, session.allowedMethods)) ||
        data.gatewayOrderId !== gatewayOrderId ||
        timestamp(data.expiresAt) !== session.expiresAt
      )
        return invalid()
      if (data.reconciliationStatus === 'REQUIRED') return 'reconciliation'
      if (data.reconciliationStatus !== 'CLEAR') return invalid()
      if (
        data.paymentStatus === 'CAPTURED' &&
        data.orderStatus === 'CONFIRMED'
      ) {
        const captured = timestamp(data.capturedAt)
        if (
          !matches(data.gatewayPaymentId, paymentId) ||
          (record(callback) &&
            data.gatewayPaymentId !== callback.razorpay_payment_id) ||
          captured < session.serverTime ||
          captured > serverTime ||
          captured >= session.expiresAt
        )
          return invalid()
        return 'confirmed'
      }
      if (data.gatewayPaymentId !== undefined || data.capturedAt !== undefined)
        return invalid()
      if (
        data.paymentStatus === 'EXPIRED' &&
        data.orderStatus === 'EXPIRED' &&
        serverTime >= session.expiresAt
      )
        return 'expired'
      if (data.orderStatus !== 'PENDING_PAYMENT') return invalid()
      switch (data.paymentStatus) {
        case 'FAILED':
          return 'failed'
        case 'CANCELLED':
          return 'cancelled'
        case 'PENDING':
          return serverTime >= session.expiresAt ? 'expired' : 'pending'
        default:
          return invalid()
      }
    },
  }
}
