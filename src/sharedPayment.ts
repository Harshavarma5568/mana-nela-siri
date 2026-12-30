import type { LiveMethod } from './paymentApi'

export const shareTokenPattern = /^sp1\.[\w-]{1,512}\.[\w-]{43}$/
const methods: LiveMethod[] = ['upi', 'card', 'netbanking']

export function sharedUrl(origin: string, base: string, token: string) {
  if (!shareTokenPattern.test(token)) throw Error('Invalid payment link')
  const url = new URL(base, origin)
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      ))
  )
    throw Error('Secure site required')
  url.search = '?pay'
  url.hash = token
  return url.href
}

type Ready = {
  status: 'ready'
  amountPaise: number
  currency: 'INR'
  keyId: string
  gatewayOrderId: string
  allowedMethods: LiveMethod[]
  until: number
}
export type SharedStatus = Ready | { status: 'confirmed' | 'unavailable' }
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
export function decodeShared(value: unknown, started: number): SharedStatus {
  if (!record(value) || value.success !== true || !record(value.data))
    throw Error('Payment unavailable')
  const d = value.data
  if (d.status === 'confirmed' || d.status === 'unavailable')
    return { status: d.status }
  if (
    d.status !== 'ready' ||
    typeof d.amountPaise !== 'number' ||
    !Number.isSafeInteger(d.amountPaise) ||
    d.amountPaise <= 0 ||
    d.currency !== 'INR' ||
    typeof d.keyId !== 'string' ||
    !/^rzp_(test|live)_[A-Za-z0-9]{14}$/.test(d.keyId) ||
    typeof d.gatewayOrderId !== 'string' ||
    !/^order_[A-Za-z0-9]{1,120}$/.test(d.gatewayOrderId) ||
    !Array.isArray(d.allowedMethods) ||
    d.allowedMethods.length === 0 ||
    d.allowedMethods.length !== new Set(d.allowedMethods).size ||
    d.allowedMethods.some(m => !methods.includes(m)) ||
    typeof d.remainingMs !== 'number' ||
    !Number.isSafeInteger(d.remainingMs) ||
    d.remainingMs < 1000 ||
    d.remainingMs > 300000 ||
    Date.now() >= started + d.remainingMs
  )
    throw Error('Payment unavailable')
  return {
    status: 'ready',
    amountPaise: d.amountPaise,
    currency: 'INR',
    keyId: d.keyId,
    gatewayOrderId: d.gatewayOrderId,
    allowedMethods: d.allowedMethods as LiveMethod[],
    until: started + d.remainingMs,
  }
}

export async function readShared(
  origin: string,
  token: string,
  signal: AbortSignal,
  callback?: unknown,
) {
  if (!shareTokenPattern.test(token)) throw Error('Payment unavailable')
  const body: Record<string, unknown> = { token }
  if (callback !== undefined) {
    if (
      !record(callback) ||
      typeof callback.razorpay_order_id !== 'string' ||
      typeof callback.razorpay_payment_id !== 'string' ||
      typeof callback.razorpay_signature !== 'string'
    )
      throw Error('Payment unverified')
    Object.assign(body, {
      razorpayOrderId: callback.razorpay_order_id,
      razorpayPaymentId: callback.razorpay_payment_id,
      razorpaySignature: callback.razorpay_signature,
    })
  }
  const base = new URL(origin)
  if (
    base.origin !== origin.replace(/\/$/, '') ||
    !['http:', 'https:'].includes(base.protocol)
  )
    throw Error('Payment unavailable')
  const started = Date.now()
  const response = await fetch(
    new URL(
      '/api/payments/shared/' + (callback === undefined ? 'status' : 'verify'),
      base,
    ),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    },
  )
  if (!response.ok) throw Error('Payment unavailable')
  const result = decodeShared(await response.json(), started)
  if (callback !== undefined && result.status === 'ready')
    throw Error('Payment unverified')
  return result
}
