import { demoProducts } from '../demoCatalogue'
import {
  applyEdit,
  Conflict,
  validateSnapshot,
  type Snapshot,
  type Command,
} from './management'

export type Fault = 'Normal' | 'Conflict' | 'Error'
type Request = { revision: number; command: Command }
type Source = (request: Request | null, signal: AbortSignal) => Promise<unknown>
export function managementAdapter(source: Source) {
  return async (
    request: Request | null,
    signal: AbortSignal,
  ): Promise<Snapshot> => {
    signal.throwIfAborted()
    const response = await source(request, signal)
    signal.throwIfAborted()
    if (!response || typeof response !== 'object' || !('status' in response))
      throw Error()
    if (response.status === 409) throw new Conflict()
    if (response.status !== 200 || !('data' in response)) throw Error()
    validateSnapshot(response.data)
    if (request && response.data.revision !== request.revision + 1)
      throw Error()
    return response.data
  }
}
export function previewCatalogue(empty = false) {
  const categories = new Map<string, Snapshot['categories'][number]>()
  const products: Snapshot['products'] = empty
    ? []
    : demoProducts.map(p => {
        if (!p.category) throw Error('Missing fixture category')
        categories.set(p.category.id, {
          ...p.category,
          slug: p.category.name.toLowerCase(),
          visible: true,
        })
        return {
          id: p.id,
          name: p.name,
          slug: p.slug,
          categoryId: p.category.id,
          description: p.description ?? p.subtitle,
          images: structuredClone(p.images),
          variantIds: p.variants.map(v => v.id),
          status: 'Draft',
          seoTitle: '',
          seoDescription: '',
        }
      })
  let data: Snapshot = {
    revision: 0,
    categories: [...categories.values()],
    products,
  }
  let fault: Fault = 'Normal'
  const request = managementAdapter(async (change, signal) => {
    await new Promise<void>(resolve => setTimeout(resolve, 200))
    signal.throwIfAborted()
    if (fault === 'Error') {
      fault = 'Normal'
      throw Error()
    }
    if (change) {
      if (fault === 'Conflict') {
        fault = 'Normal'
        data = { ...data, revision: data.revision + 1 }
      }
      if (change.revision !== data.revision) return { status: 409 }
      data = structuredClone(applyEdit(data, change.command))
    }
    return { status: 200, data: structuredClone(data) }
  })
  return {
    request,
    simulate(value: Fault) {
      fault = value
    },
  }
}
export type PreviewCatalogue = ReturnType<typeof previewCatalogue>
