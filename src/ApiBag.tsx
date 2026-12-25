import { Shipping } from './DeliveryOptions'
import { Minus, Plus, Trash2 } from 'lucide-react'
import { maxUnits, reviewCart } from './apiCart'
import type { ApiCart } from './useApiCart'
import type { CatalogueProduct } from './catalogue'
import { formatINR } from './currency'
import { ProductImage } from './Storefront'

export function ApiBag({
  origin,
  cart,
  products,
  refresh,
  shop,
}: {
  origin: string
  cart: ApiCart
  products: readonly CatalogueProduct[]
  refresh: (items: readonly CatalogueProduct[]) => void
  shop: () => void
}) {
  const { rows, subtotalPaise } = reviewCart(cart.lines, products)
  return (
    <section className="mns-page">
      <button className="back-to-collection" onClick={shop}>
        Continue shopping
      </button>
      <h1>
        Your <em>shopping bag.</em>
      </h1>
      {!rows.length ? (
        <div className="mns-empty">Your bag is empty</div>
      ) : (
        <>
          <div className="mns-cart-list">
            {rows.map(({ line, product, variant, stock, amount }) => {
              const image = product?.images[0]?.imageUrl ?? ''
              return (
                <div
                  className="mns-cart-item"
                  key={line.productVariantId}
                  role="group"
                  aria-label={product?.name ?? 'Unavailable pack'}
                >
                  <ProductImage key={image} src={image} alt="" />
                  <div>
                    <strong>{product?.name ?? 'Unavailable product'}</strong>
                    {variant && (
                      <span>
                        {variant.packLabel} &middot;{' '}
                        {formatINR(variant.pricePaise)}
                      </span>
                    )}
                    {variant &&
                      line.previousPricePaise !== variant.pricePaise && (
                        <span role="status">
                          Price changed from{' '}
                          {formatINR(line.previousPricePaise)}
                        </span>
                      )}
                    {!stock ? (
                      <span role="alert">Unavailable. Remove this pack.</span>
                    ) : stock < line.quantity ? (
                      <span role="alert">
                        Insufficient stock. Reduce or remove this pack.
                      </span>
                    ) : line.quantity === maxUnits ? (
                      <span>Order limit reached</span>
                    ) : stock === line.quantity ? (
                      <span>Stock limit reached</span>
                    ) : null}
                    <div className="mns-qty">
                      <button
                        aria-label="Decrease quantity"
                        disabled={cart.blocked}
                        onClick={() => cart.reduce(line)}
                      >
                        <Minus size={14} />
                      </button>
                      <b>{line.quantity}</b>
                      <button
                        aria-label="Increase quantity"
                        disabled={
                          cart.blocked ||
                          !variant ||
                          line.quantity >= Math.min(stock, maxUnits)
                        }
                        onClick={() =>
                          variant && void cart.add(variant, refresh)
                        }
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                  <strong>
                    {amount === null ? 'Excluded' : formatINR(amount)}
                  </strong>
                  <button
                    aria-label="Remove item"
                    disabled={cart.blocked}
                    onClick={() => cart.reduce(line, true)}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              )
            })}
          </div>
          <div className="mns-summary">
            <span>Available items subtotal</span>
            <strong>
              {subtotalPaise === null
                ? 'Unavailable'
                : formatINR(subtotalPaise)}
            </strong>
            <Shipping
              origin={origin}
              prices={rows.map(row => row.variant?.pricePaise ?? 0)}
              items={cart.lines.map(({ productVariantId, quantity }) => ({
                productVariantId,
                quantity,
              }))}
              subtotal={subtotalPaise}
              blocked={cart.blocked || rows.some(row => row.amount === null)}
            />
          </div>
        </>
      )}
    </section>
  )
}
