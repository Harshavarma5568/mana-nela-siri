import { stages, type Stage } from './guestOrder'

export type Grant = { orderNumber: string; token: string }
const prefix = 'mns.history.v1.'
export function parseGrant(value: string): Grant | null {
  const match = /^([A-Za-z0-9_-]{1,128}):(h1\.\d{13}\.[\w-]{43})$/.exec(value)
  return match ? { orderNumber: match[1], token: match[2] } : null
}

export function savedOrders(storage: Storage) {
  const grants: Grant[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (!key?.startsWith(prefix)) continue
    const grant = parseGrant(
      key.slice(prefix.length) + ':' + storage.getItem(key),
    )
    if (grant) grants.push(grant)
  }
  return grants.sort((a, b) =>
    b.token.slice(3, 16).localeCompare(a.token.slice(3, 16)),
  )
}

export function forget(storage: Storage, grant: Grant) {
  storage.removeItem(prefix + grant.orderNumber)
}

async function request(
  origin: string,
  path: 'access' | 'history',
  grant: Grant,
  signal: AbortSignal,
) {
  return fetch(new URL('/api/orders/' + path, origin), {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    headers: {
      Authorization: 'Bearer ' + grant.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ orderNumber: grant.orderNumber }),
  })
}

export async function saveConfirmed(
  origin: string,
  orderNumber: string,
  proof: string,
  signal: AbortSignal,
) {
  const response = await request(
    origin,
    'access',
    { orderNumber, token: proof },
    signal,
  )
  if (!response.ok) throw Error()
  const grant = parseGrant(orderNumber + ':' + (await response.json()).token)
  signal.throwIfAborted()
  if (!grant) throw Error()
  storeGrant(grant)
}

export function storeGrant(grant: Grant) {
  localStorage.setItem(prefix + grant.orderNumber, grant.token)
}

type Item = {
  image?: string
  productName: string
  variantLabel: string
  quantity: number
  lineTotalPaise: number
}
type Summary = {
  subtotalPaise: number
  shippingFeePaise: number
  taxPaise: number
  totalPaise: number
  confirmedAt: string
  items: Item[]
  status: Stage
  consignmentNumber: string | null
  history: { stage: Stage; date: string }[]
}

const money = (n: number) => Number.isSafeInteger(n) && n >= 0
export async function retrieve(
  origin: string,
  grant: Grant,
  signal: AbortSignal,
): Promise<Summary | string> {
  const response = await request(origin, 'history', grant, signal)
  if (response.status === 410) return 'Order access expired.'
  if (response.status === 404)
    return 'Order unavailable. This link may have been revoked.'
  if (!response.ok) throw Error()
  const { success, data } = await response.json()
  const summary: Summary = data
  if (
    success !== true ||
    data.orderNumber !== grant.orderNumber ||
    data.paymentStatus !== 'CAPTURED' ||
    data.orderStatus !== 'CONFIRMED' ||
    data.reconciliationStatus !== 'CLEAR' ||
    data.currency !== 'INR' ||
    ![
      summary.totalPaise,
      summary.shippingFeePaise,
      summary.subtotalPaise,
      summary.taxPaise,
    ].every(money) ||
    !Number.isFinite(Date.parse(summary.confirmedAt)) ||
    !Object.hasOwn(stages, summary.status) ||
    !(
      summary.consignmentNumber === null ||
      /^[A-Z]{2}\d{9}IN$/.test(summary.consignmentNumber)
    ) ||
    !Array.isArray(summary.items) ||
    !summary.items.length ||
    !summary.items.every(
      i =>
        typeof i.productName === 'string' &&
        typeof i.variantLabel === 'string' &&
        Number.isSafeInteger(i.quantity) &&
        i.quantity > 0 &&
        money(i.lineTotalPaise),
    ) ||
    summary.shippingFeePaise < 0 ||
    summary.items.reduce((sum, item) => sum + item.lineTotalPaise, 0) !==
      summary.subtotalPaise ||
    summary.subtotalPaise + summary.shippingFeePaise + summary.taxPaise !==
      summary.totalPaise ||
    !Array.isArray(summary.history) ||
    !summary.history.every(
      e => Object.hasOwn(stages, e.stage) && typeof e.date === 'string',
    )
  )
    throw Error()
  return summary
}
