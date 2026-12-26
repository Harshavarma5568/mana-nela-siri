import { createCatalogue, type CatalogueProduct } from './catalogue'
import type { Paise } from './commerce'

// Non-production fixtures only. IDs and SKUs are synthetic, never checkout references.
const oils: {
  slug: string
  name: string
  image: string
  prices: [Paise, Paise, Paise]
}[] = [
  {
    slug: 'sunflower-oil',
    name: 'Sunflower Oil',
    image: 'sunflower-oil.webp',
    prices: [32000, 64000, 160000],
  },
  {
    slug: 'groundnut-oil',
    name: 'Groundnut Oil',
    image: 'pure-peanut-oil.webp',
    prices: [35000, 70000, 175000],
  },
  {
    slug: 'kusuma-oil',
    name: 'Kusuma Oil',
    image: 'kusuma-oil.webp',
    prices: [40000, 80000, 200000],
  },
  {
    slug: 'coconut-oil',
    name: 'Coconut Oil',
    image: 'coconut-oil.webp',
    prices: [45000, 90000, 225000],
  },
  {
    slug: 'sesame-oil',
    name: 'Sesame Oil',
    image: 'sesame-oil.webp',
    prices: [42000, 84000, 210000],
  },
]

const products = oils.map<CatalogueProduct>(
  ({ slug, name, image, prices }, sortOrder) => {
    const id = `demo-${slug}`
    return {
      id,
      slug,
      name,
      sortOrder,
      description: null,
      published: null,
      category: { id: 'demo-oils', name: 'Oils' },
      images: [
        {
          id: `${id}-image`,
          imageUrl: `${import.meta.env.BASE_URL}optimized/${image}`,
          altText: name,
          sortOrder: 0,
        },
      ],
      variants: [1, 2, 5].map((litres, index) => {
        const variantId = `${id}-${litres}l`
        return {
          id: variantId,
          sku: variantId.toUpperCase(),
          packLabel: `${litres}L`,
          capacityMl: litres * 1000,
          pricePaise: prices[index],
          stockQuantity: null,
          packedWeightGrams: null,
          available: null,
        }
      }),
    }
  },
)

export const demoCatalogue = createCatalogue('demo', products)

// Demo presentation and legacy storage IDs also identify the existing nutrient artwork.
const details = [
  [
    'sunflower',
    'sunflower-oil',
    'SUNFLOWER OIL',
    'A golden addition to your kitchen.',
  ],
  [
    'peanut',
    'groundnut-oil',
    'GROUNDNUT OIL',
    'Groundnut oil from the goodness of the earth.',
  ],
  [
    'kusuma',
    'kusuma-oil',
    'SAFFLOWER OIL',
    'Discover our Kusuma oil offering.',
  ],
  [
    'coconut',
    'coconut-oil',
    'COCONUT OIL',
    'A familiar favourite from nature.',
  ],
  [
    'sesame',
    'sesame-oil',
    'GINGELLY OIL',
    'A traditional oil for everyday kitchens.',
  ],
] as const

export const demoProducts = demoCatalogue.products.map(product => {
  const detail = details.find(([, slug]) => slug === product.slug)
  if (!detail) throw new Error('Missing demo presentation')
  const [legacyId, , tag, subtitle] = detail
  return {
    ...product,
    legacyId,
    tag,
    subtitle,
    image: product.images[0].imageUrl,
  }
})

export function productById(id: string) {
  return demoProducts.find(p => p.id === id || p.legacyId === id)
}
