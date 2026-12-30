import type { Upload } from './productImages'
import { managedImage } from '../managedImage'
import { managementAdapter } from './managementAdapter'
import { decodeSession } from './session'
import { record, text, Conflict, InvalidEdit } from './validation'
import type { InventoryData } from './inventory'

// A browser can retain its push subscription after clearing the API cookie.
// Never delay sign-out indefinitely or send the capability URL to logout.
async function logoutDevice() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return {}
  const lookup = async () => {
    const registration = await navigator.serviceWorker.getRegistration(
      import.meta.env.BASE_URL + 'admin',
    )
    const subscription = await registration?.pushManager?.getSubscription()
    if (!subscription) return {}
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(subscription.endpoint),
    )
    return {
      endpointHash: Array.from(new Uint8Array(bytes), byte =>
        byte.toString(16).padStart(2, '0'),
      ).join(''),
    }
  }
  return Promise.race([
    lookup().catch(() => ({})),
    new Promise(resolve => setTimeout(() => resolve({}), 1000)),
  ])
}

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
    if (path === 'catalogue' && response.status === 409) {
      const result: unknown = await response.json().catch(() => null)
      if (record(result)) {
        switch (result.error) {
          case 'CATEGORY_IN_USE':
            throw new Conflict(
              'Move or delete all products in this category first, including drafts and disabled products.',
            )
          case 'RESTORE_CATEGORY_FIRST':
            throw new Conflict(
              'Restore the deleted category first, then restore this product.',
            )
          case 'CATEGORY_DISABLED':
            throw new Conflict(
              'This category is hidden or deleted. Reload Categories to restore and enable it.',
            )
          case 'CATEGORY_NAME_TAKEN':
            throw new Conflict(
              'This category name is already in use. Choose another name or edit the existing category.',
            )
          case 'CATEGORY_SLUG_TAKEN':
            throw new Conflict(
              'This category URL is already in use. Reopen Add category to generate another URL.',
            )
          case 'CATEGORY_URL_FIXED':
            throw new Conflict(
              'The existing category URL must be preserved. Reload Categories.',
            )
          case 'CATEGORY_DUPLICATE':
            throw new Conflict(
              'This category name or URL is already in use. Check hidden and deleted categories.',
            )
        }
      }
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
  const publicImage = (path: string) =>
    path.startsWith('/product-uploads/') ? origin + path : path
  const upload: Upload = (file, progress) =>
    new Promise((resolve, reject) => {
      if (!csrf) return reject(Error('Sign in again to upload.'))
      const xhr = new XMLHttpRequest()
      xhr.open('POST', origin + '/api/admin/images')
      xhr.withCredentials = true
      xhr.setRequestHeader('X-Admin-CSRF', csrf)
      xhr.setRequestHeader('Content-Type', file.type)
      xhr.responseType = 'json'
      xhr.timeout = 90000
      xhr.upload.onprogress = e => {
        if (e.lengthComputable) progress(Math.round((100 * e.loaded) / e.total))
      }
      xhr.onerror = xhr.ontimeout = () =>
        reject(Error('Upload interrupted. Check your connection and retry.'))
      xhr.onload = () => {
        const path: unknown = xhr.response?.imageUrl
        if (
          xhr.status === 201 &&
          typeof path === 'string' &&
          managedImage(path)
        )
          return resolve(publicImage(path))
        reject(
          Error(
            [401, 403].includes(xhr.status)
              ? 'Sign in again to upload.'
              : xhr.status === 429
                ? 'Image service busy. Retry shortly.'
                : [413, 422].includes(xhr.status)
                  ? 'Choose a valid still JPEG, PNG or WebP up to 5 MiB, 24 MP and 8192 pixels per side.'
                  : 'Image storage unavailable. Retry later.',
          ),
        )
      }
      xhr.send(file)
    })
  return {
    upload,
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
        password ?? (await logoutDevice()),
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
            imageUrl: managedImage(imageUrl)
              ? imageUrl.startsWith(origin + '/product-uploads/')
                ? imageUrl.slice(origin.length)
                : imageUrl
              : '/' + imageUrl.slice(import.meta.env.BASE_URL.length),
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
              record(image) &&
              text(image.imageUrl) &&
              managedImage(image.imageUrl)
            ) {
              image.imageUrl = publicImage(image.imageUrl)
              continue
            }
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
