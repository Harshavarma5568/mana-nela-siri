import { requireField, text, record } from './validation'
export { InvalidEdit, Conflict } from './validation'
import {
  updateInventory,
  validateInventory,
  type InventoryData,
  type InventoryCommand,
} from './inventory'
import type { CatalogueProduct } from '../catalogue'
import { managedImage } from '../managedImage'
import { slug } from '../catalogueApi'

export const statuses = [
  'Draft',
  'Published',
  'Unpublished',
  'Archived',
] as const
type Status = (typeof statuses)[number]
export type Category = {
  seoTitle?: string
  seoDescription?: string
  description?: string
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
  archivedCategories?: Category[]
}
export type Lifecycle =
  'Publish' | 'Unpublish' | 'Republish' | 'Archive' | 'Restore'
const resultingStatus: Record<Lifecycle, Status> = {
  Publish: 'Published',
  Republish: 'Published',
  Unpublish: 'Unpublished',
  Archive: 'Archived',
  Restore: 'Draft',
}
export const actionLabels: Record<Lifecycle, string> = {
  Publish: 'Publish',
  Unpublish: 'Disable',
  Republish: 'Enable',
  Archive: 'Delete',
  Restore: 'Restore draft',
}
export const statusLabels: Record<Status, string> = {
  Published: 'Published',
  Draft: 'Draft',
  Unpublished: 'Disabled',
  Archived: 'Deleted',
}
export type Command =
  | InventoryCommand
  | { kind: 'product'; id?: string; value: Content }
  | { kind: 'category'; id?: string; value: Omit<Category, 'id'> }
  | { kind: 'status'; id: string; action: Lifecycle }
  | { kind: 'archiveCategory'; id: string }
  | { kind: 'restoreCategory'; id: string }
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
    managedImage(src) ||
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
  const archived =
    value.archivedCategories === undefined ? [] : value.archivedCategories
  requireField(Array.isArray(archived), 'Invalid deleted categories.')
  const categories = new Set<string>()
  const categoryIds = new Set<string>()
  const categoryNames = new Set<string>()
  const categorySlugs = new Set<string>()
  for (const [index, row] of (
    [...value.categories, ...archived] as unknown[]
  ).entries()) {
    validateBase(row)
    requireField(typeof row.visible === 'boolean', 'Invalid category.')
    const name = row.name.trim().toLowerCase()
    requireField(
      !categoryIds.has(row.id) &&
        !categoryNames.has(name) &&
        !categorySlugs.has(row.slug),
      'Category name or slug already in use.',
    )
    categoryIds.add(row.id)
    if (index >= value.categories.length)
      requireField(!row.visible, 'Deleted category must be hidden.')
    else categories.add(row.id)
    categoryNames.add(name)
    categorySlugs.add(row.slug)
  }
  const ids = new Set<string>(),
    slugs = new Set<string>(),
    variants = new Map<string, string>()
  for (const row of value.products as unknown[]) {
    validateBase(row)
    requireField(
      text(row.categoryId) &&
        (row.status === 'Archived' ? categoryIds : categories).has(
          row.categoryId,
        ),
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
      return ['Restore']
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
  } else if (command.kind === 'restoreCategory') {
    const hidden = categories.find(c => c.id === command.id)
    const archived = next.archivedCategories?.find(c => c.id === command.id)
    const row = hidden ?? archived
    requireField(row && !row.visible, 'Category unavailable.')
    row.visible = true
    if (archived) {
      next.archivedCategories = next.archivedCategories?.filter(
        c => c.id !== row.id,
      )
      categories.push(row)
    }
  } else if (command.kind === 'archiveCategory') {
    requireField(
      !products.some(
        p => p.status !== 'Archived' && p.categoryId === command.id,
      ),
      'Move or delete all products in this category first.',
    )
    const category = categories.find(c => c.id === command.id)
    requireField(category, 'Category unavailable.')
    next.archivedCategories = [
      ...(next.archivedCategories ?? []),
      { ...category, visible: false },
    ]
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
      product &&
        (product.status !== 'Archived' ||
          (command.kind === 'status' && command.action === 'Restore')),
      'Deleted or unavailable products cannot be changed.',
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
      if (command.action === 'Publish' || command.action === 'Republish')
        requireField(
          categories.some(c => c.id === product.categoryId && c.visible),
          'Enable the category first.',
        )
      product.status = resultingStatus[command.action]
    }
  }
  validateSnapshot(next)
  return next
}
