import { useState } from 'react'
import { ArrowRight, ImageOff } from 'lucide-react'
import { demoProducts } from './demoCatalogue'
import type { Inventory } from './cart'
import { formatINR } from './currency'
import fields from './assets/fields.svg'

export function ProductImage({ src, alt }: { src: string; alt: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  if (status === 'error')
    return (
      <span role="status" className="image-error">
        <ImageOff />
        Image unavailable
      </span>
    )
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      aria-busy={status === 'loading'}
      onLoad={() => setStatus('ready')}
      onError={() => setStatus('error')}
    />
  )
}

type GridProps = {
  items: typeof demoProducts
  inventory: Inventory
  onOpen: (id: string) => void
  featured?: boolean
}

export function ProductGrid({
  items,
  inventory,
  onOpen,
  featured = false,
}: GridProps) {
  return (
    <div className="product-grid">
      {items.map(p => {
        const first = p.variants[0]
        return (
          <button
            key={p.id}
            className={
              featured ? 'collection-card mns-mini-card' : 'collection-card'
            }
            onClick={() => onOpen(p.id)}
          >
            <span className="collection-image-wrap">
              <ProductImage src={p.image} alt="" />
            </span>
            <span className="collection-card-info">
              <strong>{p.name}</strong>
              <span>
                <b>{formatINR(inventory[first.id].pricePaise)}</b> /{' '}
                {first.packLabel} demo
              </span>
              <ArrowRight size={18} aria-hidden="true" />
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function Home({
  shop,
  inventory,
  onOpen,
}: { shop: () => void } & Pick<GridProps, 'inventory' | 'onOpen'>) {
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">
            <span /> Mana Nela Siri
          </div>
          <h1>
            Pure roots.
            <br />
            <em>Pure goodness.</em>
          </h1>
          <p>
            Five traditional oils for the Indian kitchen, from sunflower and
            groundnut to sesame.
          </p>
          <div className="hero-buttons">
            <button className="primary-button" onClick={shop}>
              Shop our oils <ArrowRight size={19} />
            </button>
            <a className="story-link" href="#heritage">
              Our heritage
            </a>
          </div>
        </div>
        <div className="harvest" aria-hidden="true">
          <img className="fields" src={fields} alt="" />
          <div className="bottles">
            {['groundnut-oil', 'sunflower-oil', 'sesame-oil'].map(slug => {
              const oil = demoProducts.find(p => p.slug === slug)
              return (
                oil && (
                  <img key={slug} src={oil.image} alt="" fetchPriority="high" />
                )
              )
            })}
          </div>
        </div>
      </section>
      <section className="discovery">
        <div className="section-heading">
          <h2>Our oils</h2>
          <button className="text-button" onClick={shop}>
            Shop all oils <ArrowRight size={17} />
          </button>
        </div>
        <ProductGrid
          items={demoProducts}
          inventory={inventory}
          onOpen={onOpen}
          featured
        />
      </section>
      <section id="heritage" className="heritage" tabIndex={-1}>
        <img
          src={import.meta.env.BASE_URL + 'optimized/basava-hero.webp'}
          loading="lazy"
          alt="Basava wearing a wooden yoke"
        />
        <div>
          <span className="eyebrow">Our heritage</span>
          <h2>The richness of our soil</h2>
          <p>
            Basava, the bull in our brand story, walks in a circle to turn a
            wooden oil mill called a chekku. That familiar rhythm inspires Mana
            Nela Siri.
          </p>
          <button className="text-button" onClick={shop}>
            Explore the collection <ArrowRight size={17} />
          </button>
        </div>
      </section>
    </>
  )
}
