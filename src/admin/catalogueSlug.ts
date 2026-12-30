type Kind = 'product' | 'category'
type Identity = { name: string; slug: string }

// Existing links stay valid when the owner changes a display name.
export function catalogueIdentity(
  name: string,
  kind: Kind,
  existing: Identity | undefined,
  rows: readonly Identity[],
  categoryKey = '',
): Identity {
  name = name.trim()
  if (existing) return { name, slug: existing.slug }

  const base =
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || kind
  // Archived categories are not in the owner snapshot. A per-draft key
  // avoids reusing their URLs without changing the backend contract.
  const key = kind === 'category' && categoryKey ? '-' + categoryKey : ''
  const used = new Set(rows.map(row => row.slug))
  for (let index = 1; ; index++) {
    const suffix = key + (index === 1 ? '' : '-' + index)
    const slug = base.slice(0, 160 - suffix.length).replace(/-+$/g, '') + suffix
    if (!used.has(slug)) return { name, slug }
  }
}
