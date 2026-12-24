/** INR amounts in whole paise, matching the product API. */
export type Paise = number

export type ProductVariant = {
  id: string
  sku: string
  packLabel: string
  pricePaise: Paise
  compareAtPricePaise: Paise | null
  stockQuantity: number
}

export type Product = {
  id: string
  name: string
  slug: string
  description: string | null
  sortOrder: number
  images: {
    id: string
    imageUrl: string
    altText: string | null
    sortOrder: number
  }[]
  variants: ProductVariant[]
}

export type CartItem = {
  productId: Product['id']
  variantId: ProductVariant['id']
  quantity: number
}

// The local demo identifies packs by label and has no API variant IDs.
export type DemoCartItem = Omit<CartItem, 'variantId'> & { pack: string }

export type DemoProduct = {
  id: string
  name: string
  tag: string
  subtitle: string
  image: string
  pricePaise: Paise
  stock: number
}
