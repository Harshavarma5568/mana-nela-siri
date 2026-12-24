import type { DemoCartItem, DemoProduct, Paise } from './commerce'

// Only the existing demo scales its base price. API variants carry their own price.
export function demoPackPricePaise(basePaise: Paise, pack: string): Paise {
  return pack === '1 litre' ? basePaise * 2 : basePaise
}

export function demoCartTotalPaise(
  cart: readonly DemoCartItem[],
  products: readonly Pick<DemoProduct, 'id' | 'pricePaise'>[],
): Paise {
  return cart.reduce((sum, item) => {
    const product = products.find(p => p.id === item.productId)
    if (!product) return sum
    return (
      sum + demoPackPricePaise(product.pricePaise, item.pack) * item.quantity
    )
  }, 0)
}
