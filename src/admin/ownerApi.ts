import { managementAdapter } from './managementAdapter'
import { decodeSession } from './session'
import { record, text, Conflict, InvalidEdit } from './validation'
import type { InventoryData } from './inventory'

export class AccessDenied extends Error {}
export function ownerApi(origin: string, expired: () => void) {
  const url = new URL(origin)
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
  )
    throw Error()
  let csrf = ''
  async function transport(path: string, body?: unknown, signal?: AbortSignal) {
    const login = path === 'login'
    if (body && !login && !csrf) throw new AccessDenied()
    const timeout = AbortSignal.timeout(20000)
    const response = await fetch(origin + '/api/admin/' + path, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(body
        ? {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Admin-CSRF': login ? 'login' : csrf,
            },
            body: JSON.stringify(body),
          }
        : {}),
    })
    signal?.throwIfAborted()
    if (response.status === 401 || response.status === 403) {
      if (!login) {
        csrf = ''
        expired()
      }
      throw new AccessDenied()
    }
    if (response.status === 409 || response.status === 404) throw new Conflict()
    if (response.status === 400)
      throw new InvalidEdit(
        'Check required fields. Publishing requires a visible category, description, image with alt text and active variant with dimensions.',
      )
    if (!response.ok) throw Error()
    return response
  }
  async function send(path: string, body?: unknown, signal?: AbortSignal) {
    const response = await transport(path, body, signal)
    const result: unknown = await response.json()
    if (path.startsWith('payments?') && Array.isArray(result))
      return { data: result } as Record<string, unknown>
    signal?.throwIfAborted()
    if (!record(result)) throw Error()
    return result
  }
  return {
    send,
    async csv(kind: string, range: string, signal: AbortSignal) {
      if (
        !['orders', 'payments', 'inventory', 'movements', 'sales'].includes(
          kind,
        )
      )
        throw Error()
      const res = await transport(
        'exports/' + kind + '?' + range,
        undefined,
        signal,
      )
      if (!res.headers.get('content-type')?.startsWith('text/csv'))
        throw Error()
      const blob = await res.blob()
      signal.throwIfAborted()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = kind + '.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    },
    forget() {
      csrf = ''
    },
    // Another tab can revoke or replace the cookie while this workspace is hidden.
    async revalidate(signal: AbortSignal) {
      const expected = csrf
      if (!expected) throw new AccessDenied()
      try {
        const result = await send('session', undefined, signal)
        const session = decodeSession(result)
        if (session.state !== 'active' || result.csrfToken !== expected)
          throw new AccessDenied()
      } catch (error) {
        if (!signal.aborted && csrf === expected) {
          csrf = ''
          expired()
        }
        throw error
      }
    },
    async authenticate(
      signal: AbortSignal,
      credentials?: { email: string; password: string },
    ) {
      const result = await send(
        credentials ? 'login' : 'session',
        credentials,
        signal,
      )
      const session = decodeSession(result)
      if (
        session.state !== 'active' ||
        !text(result.csrfToken) ||
        !/^[-\w]{43}$/.test(result.csrfToken)
      )
        throw Error()
      csrf = result.csrfToken
      return session
    },
    async end(password?: { currentPassword: string; newPassword: string }) {
      const result = await send(
        password ? 'password' : 'logout',
        password ?? {},
      )
      if (result.status !== 'unauthorized') throw Error()
      csrf = ''
    },
    request: managementAdapter(async (change, signal) => {
      // Storefront assets use the Vite base. The owner API accepts root paths only.
      let body = change ?? undefined
      if (change?.command.kind === 'product') {
        const { command } = change
        const images = command.value.images.map(
          ({ id, altText, imageUrl, sortOrder }) => ({
            id,
            altText,
            sortOrder,
            imageUrl: '/' + imageUrl.slice(import.meta.env.BASE_URL.length),
          }),
        )
        body = {
          ...change,
          command: { ...command, value: { ...command.value, images } },
        }
      }
      const result = await send('catalogue', body, signal)
      if (record(result.data) && Array.isArray(result.data.products)) {
        for (const p of result.data.products) {
          if (!record(p) || !Array.isArray(p.images)) throw Error()
          for (const image of p.images) {
            if (
              !record(image) ||
              !text(image.imageUrl) ||
              !/^\/optimized\/[\w-]{1,160}\.webp$/.test(image.imageUrl)
            )
              throw Error()
            image.imageUrl = import.meta.env.BASE_URL + image.imageUrl.slice(1)
          }
        }
      }
      return result
    }),
    async movements(
      page: number,
      signal: AbortSignal,
    ): Promise<InventoryData['movements']> {
      const result = await send(
        'inventory/movements?page=' + page,
        undefined,
        signal,
      )
      if (result.page !== page || !Array.isArray(result.data)) throw Error()
      return result.data.map(entry => {
        if (!record(entry) || !text(entry.id) || !record(entry.adjustment))
          throw Error()
        const m = entry.adjustment
        if (
          !text(m.variantId) ||
          !text(m.sku) ||
          !text(m.actor) ||
          !text(m.reason) ||
          !text(m.operation) ||
          typeof m.at !== 'number' ||
          !Number.isFinite(new Date(m.at).getTime()) ||
          ![m.before, m.after, m.reserved].every(Number.isSafeInteger)
        )
          throw Error()
        return { ...m, id: entry.id } as InventoryData['movements'][number]
      })
    },
  }
}
export type OwnerApi = ReturnType<typeof ownerApi>
