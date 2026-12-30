import { useEffect } from 'react'

type Source = {
  name: string
  description?: string | null
  seoTitle?: string
  seoDescription?: string
}
export function metadata(item: Source) {
  const copy =
    typeof item.description === 'string'
      ? item.description.trim().replace(/\s+/gu, ' ')
      : ''
  const chars = Array.from(copy)
  const end =
    chars.length <= 160 ? chars.length : chars.slice(0, 161).lastIndexOf(' ')
  return {
    title:
      (typeof item.seoTitle === 'string' && item.seoTitle.trim()) ||
      item.name.trim() + ' | Mana Nela Siri',
    description:
      (typeof item.seoDescription === 'string' && item.seoDescription.trim()) ||
      chars.slice(0, Math.max(0, end)).join(''),
  }
}

export function CatalogueSeo({ item }: { item: Source }) {
  const { title, description } = metadata(item)
  useEffect(() => {
    const previous = document.title
    document.title = title
    const restore = [
      'description',
      'og:title',
      'og:description',
      'twitter:title',
      'twitter:description',
    ].map(key => {
      const attr = key.startsWith('og:') ? 'property' : 'name'
      const existing = document.head.querySelector<HTMLMetaElement>(
        `meta[${attr}="${key}"]`,
      )
      const tag = existing ?? document.createElement('meta')
      const old = tag.content
      tag.setAttribute(attr, key)
      tag.content = key.endsWith('title') ? title : description
      if (!existing) document.head.append(tag)
      return () => {
        if (existing) tag.content = old
        else tag.remove()
      }
    })
    return () => {
      document.title = previous
      restore.forEach(fn => fn())
    }
  }, [title, description])
  return null
}
