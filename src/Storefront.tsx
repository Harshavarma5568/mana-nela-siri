import { useContext, useState } from 'react'
import { ArrowRight, ImageOff } from 'lucide-react'
import type { CatalogueProduct } from './catalogue'
import type { Inventory } from './cart'
import { formatINR } from './currency'
import fields from './assets/fields.svg'
import { Profiles } from './publicSettings'

export function SocialLinks() {
  return (
    <nav className="social-links" aria-label="Mana Nela Siri on social media">
      {useContext(Profiles).map(({ platform, href }) => (
        <a
          key={platform}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Mana Nela Siri on ${platform} (opens in a new tab)`}
          title={platform}
        >
          <svg
            aria-hidden="true"
            focusable="false"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="currentColor"
          >
            {platform === 'Instagram' ? (
              <>
                <g fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="3" width="18" height="18" rx="5" />
                  <circle cx="12" cy="12" r="4.25" />
                </g>
                <circle cx="17.5" cy="6.5" r="1.25" />
              </>
            ) : (
              <path
                fillRule="evenodd"
                d="M12 4.5c-2.4 0-7.5.1-9 .7C1.3 6 1 8.3 1 12s.3 6 2 6.8c1.5.6 6.6.7 9 .7s7.5-.1 9-.7c1.7-.8 2-3.1 2-6.8s-.3-6-2-6.8c-1.5-.6-6.6-.7-9-.7ZM10 8.5l6 3.5-6 3.5Z"
              />
            )}
          </svg>
        </a>
      ))}
    </nav>
  )
}

export function ProductImage({ src, alt }: { src: string; alt: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  if (!src || status === 'error')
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
  items: readonly CatalogueProduct[]
  inventory?: Inventory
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
        const first = inventory
          ? p.variants[0]
          : p.variants.find(v => v.available !== false)
        const image = p.images[0]?.imageUrl ?? ''
        return (
          <button
            key={p.id}
            className={
              featured ? 'collection-card mns-mini-card' : 'collection-card'
            }
            onClick={() => onOpen(p.id)}
          >
            <span className="collection-image-wrap">
              <ProductImage key={image} src={image} alt="" />
            </span>
            <span className="collection-card-info">
              <strong>{p.name}</strong>
              <span>
                {first ? (
                  <>
                    <b>
                      {formatINR(
                        inventory
                          ? inventory[first.id].pricePaise
                          : first.pricePaise,
                      )}
                    </b>{' '}
                    / {first.packLabel}
                    {inventory && ' demo'}
                  </>
                ) : (
                  'Unavailable'
                )}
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
  items,
  inventory,
  onOpen,
}: { shop: () => void } & GridProps) {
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
            {inventory
              ? 'Five traditional oils for the Indian kitchen, from sunflower and groundnut to sesame.'
              : 'Traditional oils for the Indian kitchen.'}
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
              const image = items.find(
                p => p.slug === slug || p.slug === slug.replace(/-oil$/, ''),
              )?.images[0]?.imageUrl
              return (
                image && (
                  <img
                    key={slug}
                    src={image}
                    alt=""
                    fetchPriority="high"
                    onError={event => {
                      event.currentTarget.hidden = true
                    }}
                  />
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
          items={items}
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
          <SocialLinks />
        </div>
      </section>
    </>
  )
}
