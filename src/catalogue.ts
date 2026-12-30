import type {
  Product as ProductDto,
  ProductVariant as VariantDto,
} from './commerce'

export type CatalogueVariant = Omit<
  VariantDto,
  'stockQuantity' | 'compareAtPricePaise'
> & {
  capacityMl: number | null
  stockQuantity: number | null
  packedWeightGrams: number | null
  available: boolean | null
}

export type CatalogueProduct = Omit<ProductDto, 'variants'> & {
  category: { id: string; name: string } | null
  published: boolean | null
  variants: CatalogueVariant[]
}

export interface Catalogue {
  readonly source: 'demo' | 'api'
  readonly products: readonly CatalogueProduct[]
  findProduct(id: string): CatalogueProduct | undefined
  findVariant(id: string): CatalogueVariant | undefined
}

function checkInteger(value: number, minimum: number, field: string) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`Invalid ${field}`)
  }
}

export function createCatalogue(
  source: Catalogue['source'],
  products: CatalogueProduct[],
): Catalogue {
  const byId = new Map<string, CatalogueProduct>()
  const variants = new Map<string, CatalogueVariant>()
  for (const product of products) {
    if (!product.id.trim() || byId.has(product.id))
      throw new Error('Invalid product ID')
    byId.set(product.id, product)
    for (const variant of product.variants) {
      if (!variant.id.trim() || variants.has(variant.id))
        throw new Error('Invalid variant ID')
      checkInteger(variant.pricePaise, 1, 'price')
      if (variant.stockQuantity !== null || source === 'api') {
        checkInteger(variant.stockQuantity ?? NaN, 0, 'stock')
      }
      if (variant.packedWeightGrams !== null)
        checkInteger(variant.packedWeightGrams, 1, 'weight')
      if (variant.capacityMl !== null)
        checkInteger(variant.capacityMl, 1, 'capacity')
      variants.set(variant.id, variant)
    }
  }
  return {
    source,
    products,
    findProduct: id => byId.get(id),
    findVariant: id => variants.get(id),
  }
}

// The caller supplies decoded DTOs. A failed request must reach the caller unchanged.
export async function loadApiCatalogue(
  readProducts: () => Promise<ProductDto[]>,
): Promise<Catalogue> {
  const products = await readProducts()
  return createCatalogue(
    'api',
    products.map(product => ({
      ...product,
      category: product.category ?? null,
      published: null,
      variants: product.variants.map(
        ({ id, sku, packLabel, pricePaise, stockQuantity }) => ({
          id,
          sku,
          packLabel,
          pricePaise,
          stockQuantity,
          capacityMl: null,
          packedWeightGrams: null,
          // Active variants can have zero stock. Positive stock alone cannot guarantee fulfilment.
          available: stockQuantity === 0 ? false : null,
        }),
      ),
    })),
  )
}
