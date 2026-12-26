import { loadApiCatalogue } from './catalogue'
import type { Product } from './commerce'

export function commerceConfig(mode: string | undefined, base?: string) {
  if (mode === undefined || mode === 'demo') return { mode: 'demo' } as const
  if (mode === 'api' && base) {
    try {
      const url = new URL(base)
      if (
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' &&
            ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) &&
        url.pathname === '/' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      )
        return { mode: 'api', origin: url.origin } as const
    } catch {
      // Invalid configuration must never activate the demo store.
    }
  }
  return { mode: 'invalid' } as const
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

export function slug(value: unknown): value is string {
  return (
    text(value) &&
    value.length <= 160 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  )
}

function validProduct(p: unknown): p is Product {
  return (
    record(p) &&
    text(p.id) &&
    text(p.name) &&
    slug(p.slug) &&
    (p.description === null || typeof p.description === 'string') &&
    Number.isSafeInteger(p.sortOrder) &&
    Array.isArray(p.images) &&
    p.images.every(
      (i: unknown) =>
        record(i) &&
        text(i.id) &&
        typeof i.imageUrl === 'string' &&
        (i.altText === null || typeof i.altText === 'string') &&
        Number.isSafeInteger(i.sortOrder),
    ) &&
    Array.isArray(p.variants) &&
    p.variants.every(
      (v: unknown) =>
        record(v) &&
        text(v.id) &&
        text(v.sku) &&
        text(v.packLabel) &&
        Number.isSafeInteger(v.pricePaise) &&
        Number.isSafeInteger(v.stockQuantity) &&
        (v.compareAtPricePaise === null ||
          (typeof v.compareAtPricePaise === 'number' &&
            Number.isSafeInteger(v.compareAtPricePaise) &&
            v.compareAtPricePaise >= 0)),
    )
  )
}

function imageUrl(path: string, origin: string) {
  // Bundled product assets belong to the storefront, not the API.
  if (/^\/optimized\/[\w-]{1,160}\.webp$/.test(path))
    return import.meta.env.BASE_URL + path.slice(1)
  if (path.trim()) {
    try {
      const url = new URL(path, origin)
      if (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password
      )
        return url.href
    } catch {
      // An unusable image should not hide the product.
    }
  }
  return ''
}

export class ProductUnavailable extends Error {}

export function readCatalogue(
  origin: string,
  signal: AbortSignal,
  detail?: string,
) {
  return loadApiCatalogue(async () => {
    if (detail !== undefined && !slug(detail)) throw new ProductUnavailable()
    const response = await fetch(
      origin + '/api/products' + (detail ? '/' + detail : ''),
      {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'application/json' },
      },
    )
    if (detail && response.status === 404) throw new ProductUnavailable()
    if (!response.ok) throw new Error('Catalogue request failed')
    const body: unknown = await response.json()
    if (!record(body) || body.success !== true)
      throw new Error('Invalid response')
    const rows: unknown = detail ? [body.data] : body.data
    if (
      !Array.isArray(rows) ||
      !rows.every(validProduct) ||
      new Set(rows.map(p => p.slug)).size !== rows.length ||
      (detail && rows[0].slug !== detail)
    )
      throw new Error('Invalid catalogue')
    return rows.map(p => ({
      ...p,
      images: p.images.map(i => ({
        ...i,
        imageUrl: imageUrl(i.imageUrl, origin),
      })),
    }))
  })
}
