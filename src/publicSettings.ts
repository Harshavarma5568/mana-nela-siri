import { createContext, useEffect, useState } from 'react'
import { socialLinks } from './socialLinks'
import { record, text } from './admin/validation'

type Link = { platform: (typeof socialLinks)[number]['platform']; href: string }
export const Profiles = createContext<readonly Link[]>(socialLinks)
export function decodePublic(value: unknown) {
  if (!record(value) || value.success !== true || !record(value.data))
    throw Error()
  const {
    store,
    title,
    description,
    homepage = '',
    email,
    phone,
    instagram,
    youtube,
  } = value.data
  if (
    !text(store) ||
    !text(title) ||
    typeof description !== 'string' ||
    typeof homepage !== 'string' ||
    typeof email !== 'string' ||
    typeof phone !== 'string'
  )
    throw Error()
  const links: Link[] = socialLinks.map(({ platform }) => {
    const href = platform === 'Instagram' ? instagram : youtube
    const domain = platform === 'Instagram' ? 'instagram.com' : 'youtube.com'
    if (!text(href)) throw Error()
    const u = new URL(href)
    if (
      u.protocol !== 'https:' ||
      ![domain, 'www.' + domain].includes(u.hostname) ||
      u.username ||
      u.password ||
      u.port ||
      u.search ||
      u.hash ||
      u.href !== href ||
      !/^\/@?[\w.-]+\/?$/.test(u.pathname)
    )
      throw Error()
    return { platform, href }
  })
  return { store, title, description, homepage, email, phone, links }
}
export function usePublicSettings(origin: string) {
  const [settings, set] = useState<ReturnType<typeof decodePublic> | null>()
  useEffect(() => {
    const c = new AbortController()
    const title = document.title
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    )
    const previous = meta?.content
    const og = document.querySelector<HTMLMetaElement>(
      'meta[property="og:description"]',
    )
    const previousOg = og?.content
    if (meta) meta.content = ''
    if (og) og.content = ''
    fetch(origin + '/api/settings', {
      signal: AbortSignal.any([c.signal, AbortSignal.timeout(12000)]),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    })
      .then(res => {
        if (!res.ok) throw Error()
        return res.json()
      })
      .then(decodePublic)
      .then(data => {
        if (c.signal.aborted) return
        document.title = data.title
        if (meta) meta.content = data.description
        if (og) og.content = data.description
        set(data)
      })
      .catch(() => {
        if (!c.signal.aborted) set(null)
      })
    return () => {
      c.abort()
      document.title = title
      if (meta) meta.content = previous ?? ''
      if (og) og.content = previousOg ?? ''
    }
  }, [origin])
  return settings
}
