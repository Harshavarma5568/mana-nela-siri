import { requireField, text, record } from './validation'
export { InvalidEdit, Conflict } from './validation'
import {
  updateInventory,
  validateInventory,
  type InventoryData,
  type InventoryCommand,
} from './inventory'
import type { CatalogueProduct } from '../catalogue'
import { slug } from '../catalogueApi'

export const statuses = [
  'Draft',
  'Published',
  'Unpublished',
  'Archived',
] as const
type Status = (typeof statuses)[number]
export type Category = {
  id: string
  name: string
  slug: string
  visible: boolean
}
export type Content = Pick<CatalogueProduct, 'name' | 'slug' | 'images'> & {
  description: string
  categoryId: string
  seoTitle: string
  seoDescription: string
}
export type Product = Content & {
  id: string
  status: Status
  variantIds: string[]
}
export type Snapshot = {
  inventory: InventoryData
  revision: number
  products: Product[]
  categories: Category[]
}
export type Lifecycle = 'Publish' | 'Unpublish' | 'Republish' | 'Archive'
export type Command =
  | InventoryCommand
  | { kind: 'product'; id?: string; value: Content }
  | { kind: 'category'; id?: string; value: Omit<Category, 'id'> }
  | { kind: 'status'; id: string; action: Lifecycle }
  | { kind: 'archiveCategory'; id: string }
  | { kind: 'move'; id: string; direction: -1 | 1 }
function validateBase(row: unknown): asserts row is Record<string, unknown> & {
  id: string
  name: string
  slug: string
} {
  requireField(record(row) && text(row.id) && text(row.name), 'Enter a name.')
  requireField(
    slug(row.slug),
    'Use a unique slug of up to 160 lowercase letters, numbers and single hyphens.',
  )
}
function imageSource(src: unknown) {
  if (!text(src)) return false
  const prefix = import.meta.env.BASE_URL + 'optimized/'
  return (
    (src.startsWith(prefix) &&
      /^[\w-]+\.webp$/.test(src.slice(prefix.length))) ||
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(src)
  )
}

export function validateSnapshot(value: unknown): asserts value is Snapshot {
  requireField(
    record(value) &&
      Number.isSafeInteger(value.revision) &&
      Number(value.revision) >= 0 &&
      Array.isArray(value.categories) &&
      Array.isArray(value.products),
    'Invalid catalogue.',
  )
  const categories = new Map<string, boolean>()
  const categoryNames = new Set<string>()
  const categorySlugs = new Set<string>()
  for (const row of value.categories as unknown[]) {
    validateBase(row)
    requireField(typeof row.visible === 'boolean', 'Invalid category.')
    const name = row.name.trim().toLowerCase()
    requireField(
      !categories.has(row.id) &&
        !categoryNames.has(name) &&
        !categorySlugs.has(row.slug),
      'Category name or slug already in use.',
    )
    categories.set(row.id, row.visible)
    categoryNames.add(name)
    categorySlugs.add(row.slug)
  }
  const ids = new Set<string>(),
    slugs = new Set<string>(),
    variants = new Map<string, string>()
  for (const row of value.products as unknown[]) {
    validateBase(row)
    requireField(
      text(row.categoryId) && categories.has(row.categoryId),
      'Choose an existing category.',
    )
    requireField(
      !ids.has(row.id) && !slugs.has(row.slug),
      'Product slug already in use.',
    )
    ids.add(row.id)
    slugs.add(row.slug)
    requireField(
      statuses.some(s => s === row.status) &&
        typeof row.description === 'string' &&
        typeof row.seoTitle === 'string' &&
        typeof row.seoDescription === 'string' &&
        Array.isArray(row.variantIds) &&
        row.variantIds.every(text) &&
        Array.isArray(row.images),
      'Invalid product data.',
    )
    for (const id of row.variantIds as string[]) {
      requireField(!variants.has(id), 'Duplicate variant reference.')
      variants.set(id, row.id)
    }
    const images = new Set<string>()
    for (const [index, image] of (row.images as unknown[]).entries()) {
      requireField(
        record(image) &&
          text(image.id) &&
          !images.has(image.id) &&
          imageSource(image.imageUrl) &&
          image.sortOrder === index &&
          (image.altText === null || typeof image.altText === 'string'),
        'Invalid product image.',
      )
      images.add(image.id)
      if (row.status === 'Published')
        requireField(
          text(image.altText),
          'Add alt text for each image before publishing.',
        )
    }
    if (row.status === 'Published') {
      requireField(
        categories.get(row.categoryId),
        'Published products require a visible category. Unpublish or reassign them first.',
      )
      requireField(
        text(row.description) && images.size,
        'Add a description and at least one image before publishing.',
      )
    }
  }
  validateInventory(value.inventory, variants)
}

export function allowed(status: Status): Lifecycle[] {
  switch (status) {
    case 'Draft':
      return ['Publish', 'Archive']
    case 'Published':
      return ['Unpublish', 'Archive']
    case 'Unpublished':
      return ['Republish', 'Archive']
    case 'Archived':
      return []
  }
}
export function applyEdit(current: Snapshot, command: Command): Snapshot {
  const next = structuredClone(current)
  next.revision++
  const { products, categories } = next
  if (command.kind === 'variant' || command.kind === 'adjust')
    updateInventory(next, command)
  else if (command.kind === 'category') {
    const index = categories.findIndex(c => c.id === command.id)
    const category = { ...command.value, id: command.id ?? crypto.randomUUID() }
    if (command.id === undefined) categories.push(category)
    else {
      requireField(index >= 0, 'Category unavailable.')
      categories[index] = category
    }
  } else if (command.kind === 'archiveCategory') {
    requireField(
      !products.some(p => p.categoryId === command.id),
      'Category in use.',
    )
    next.categories = categories.filter(c => c.id !== command.id)
  } else if (command.kind === 'move') {
    const from = categories.findIndex(c => c.id === command.id)
    const to = from + command.direction
    requireField(
      from >= 0 &&
        to >= 0 &&
        to < categories.length &&
        Math.abs(command.direction) === 1,
      'Invalid category position.',
    )
    categories.splice(to, 0, ...categories.splice(from, 1))
  } else if (command.kind === 'product' && command.id === undefined) {
    products.unshift({
      ...command.value,
      id: crypto.randomUUID(),
      status: 'Draft',
      variantIds: [],
    })
  } else {
    const index = products.findIndex(p => p.id === command.id)
    const product = products[index]
    requireField(
      product && product.status !== 'Archived',
      'Archived or unavailable products cannot be changed.',
    )
    if (command.kind === 'product')
      products[index] = {
        ...command.value,
        id: product.id,
        status: product.status,
        variantIds: product.variantIds,
      }
    else {
      requireField(
        allowed(product.status).includes(command.action),
        'Invalid publication change.',
      )
      product.status =
        command.action === 'Archive'
          ? 'Archived'
          : command.action === 'Unpublish'
            ? 'Unpublished'
            : 'Published'
    }
  }
  validateSnapshot(next)
  return next
}
