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
  category?: { id: string; name: string } | null
  id: string
  name: string
  slug: string
  description: string | null
  seoTitle?: string
  seoDescription?: string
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
