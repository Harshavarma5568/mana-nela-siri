import { useState } from 'react'
import { OrderPackingAnimation, oilArtwork } from './OrderPackingAnimation'
import type { Receipt } from './guestOrder'
import { services } from './shipping'
import './order-confirmation.css'

const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function price(paise: number) {
  return Number.isSafeInteger(paise) ? money.format(paise / 100) : '\u2014'
}

export function LuxuryOrderConfirmation({
  receipt,
  destination,
}: {
  receipt: Receipt
  destination: string
}) {
  const { order, review, service } = receipt
  const [copyStatus, setCopyStatus] = useState('')

  async function copyOrder() {
    try {
      await navigator.clipboard.writeText(order.orderNumber)
      setCopyStatus('Order ID copied')
    } catch {
      setCopyStatus('Select the order ID to copy it manually.')
    }
  }

  return (
    <div className="lux-confirmation">
      <header className="lux-hero">
        <img
          className="lux-brand"
          src={import.meta.env.BASE_URL + 'optimized/logo.webp'}
          alt="Mana Nela Siri"
        />
        <span className="lux-eyebrow">ROOTED IN PURITY</span>
        <OrderPackingAnimation product={review.items[0]?.productName ?? ''} />
        <span className="lux-success">PAYMENT VERIFIED</span>
        <h3>Goodness awaits you.</h3>
        <p>
          Thank you for choosing purity. Your order is confirmed and will be
          prepared with care.
        </p>
      </header>

      <section className="lux-ticket" aria-label="Order reference">
        <span className="lux-eyebrow">YOUR ORDER REFERENCE</span>
        <div className="lux-reference">
          <strong>{order.orderNumber}</strong>
          <button type="button" onClick={copyOrder}>
            Copy ID
          </button>
        </div>
        <span role="status">{copyStatus}</span>
        <div className="lux-paid">
          <span>Total paid</span>
          <strong>{price(review.totalPaise)}</strong>
        </div>
      </section>

      <section className="lux-card">
        <span className="lux-eyebrow">YOUR SELECTION</span>
        <h3>Order summary</h3>
        {review.items.map(item => {
          const image = oilArtwork(item.productName)
          return (
            <div className="lux-item" key={item.productVariantId}>
              {image && <img src={image} alt="" />}
              <div>
                <strong>{item.productName}</strong>
                <small>
                  {item.variantLabel} / Qty {item.quantity}
                </small>
              </div>
              <b>{price(item.lineTotalPaise)}</b>
            </div>
          )
        })}
        <dl className="lux-totals">
          <div>
            <dt>Subtotal</dt>
            <dd>{price(review.subtotalPaise)}</dd>
          </div>
          <div>
            <dt>Shipping</dt>
            <dd>
              {review.shippingFeePaise === 0
                ? 'FREE'
                : price(review.shippingFeePaise)}
            </dd>
          </div>
          <div>
            <dt>{review.productGstRateBps === 500 ? 'GST (5%)' : 'Tax'}</dt>
            <dd>{price(review.taxPaise)}</dd>
          </div>
          <div>
            <dt>Total paid</dt>
            <dd>{price(review.totalPaise)}</dd>
          </div>
        </dl>
      </section>

      <section className="lux-card lux-destination">
        <span className="lux-eyebrow">FROM OUR HOME TO YOURS</span>
        <h3>Delivery destination</h3>
        <p>{destination}</p>
        <small>{services[service]}</small>
      </section>
    </div>
  )
}
