import './oilJourney.css'
import './clientBanner.css'
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ImageOff,
  Pause,
  Play,
} from 'lucide-react'
import { moveCarousel, type CarouselPosition } from './homeCarousel'
import './homeCarousel.css'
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

export function ProductImage({
  src,
  alt,
  eager = false,
}: {
  src: string
  alt: string
  eager?: boolean
}) {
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
      loading={eager ? 'eager' : 'lazy'}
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
              <strong>
                {p.name.replace(/\s+\((?:Black|White) Nuvvula Oil\)$/, '')}
              </strong>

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

function oilDisplayName(product: CatalogueProduct) {
  return product.name.replace(/\s+\((?:Black|White) Nuvvula Oil\)$/, '')
}

export function HomeOilCarousel({ items, inventory, onOpen }: GridProps) {
  const [position, setPosition] = useState<CarouselPosition>({
    index: 0,
    previous: null,
    direction: 1,
    revision: 0,
  })
  const [playing, setPlaying] = useState(true)
  const [reduced, setReduced] = useState(true)
  const [visible, setVisible] = useState(false)
  const [inView, setInView] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const region = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const suppressClick = useRef(0)
  const priceId = useId()
  const count = items.length
  const hasItems = count > 0
  const index = Math.min(position.index, Math.max(0, count - 1))
  const active = items[index]
  const previous =
    position.previous === null ? undefined : items[position.previous]

  const move = useCallback(
    (direction: 1 | -1, target?: number) => {
      setPosition(current => moveCarousel(current, count, direction, target))
    },
    [count],
  )

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const syncMotion = () => setReduced(media.matches)
    const syncVisibility = () => setVisible(!document.hidden)
    syncMotion()
    syncVisibility()
    media.addEventListener('change', syncMotion)
    document.addEventListener('visibilitychange', syncVisibility)
    const element = region.current
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            entries => setInView(!!entries[0]?.isIntersecting),
            { threshold: 0.25 },
          )
    if (element && observer) observer.observe(element)
    else setInView(true)
    return () => {
      observer?.disconnect()
      media.removeEventListener('change', syncMotion)
      document.removeEventListener('visibilitychange', syncVisibility)
    }
  }, [hasItems])

  const auto =
    count > 1 &&
    playing &&
    !reduced &&
    visible &&
    inView &&
    !hovered &&
    !focused
  useEffect(() => {
    if (!auto) return
    const timer = window.setTimeout(() => move(1), 2800)
    return () => window.clearTimeout(timer)
  }, [auto, position.revision, move])

  useEffect(() => {
    if (position.previous === null) return
    const revision = position.revision
    const timer = window.setTimeout(() => {
      setPosition(current =>
        current.revision === revision
          ? { ...current, previous: null }
          : current,
      )
    }, 670)
    return () => window.clearTimeout(timer)
  }, [position.previous, position.revision])

  const nextImage =
    count > 1 ? items[(index + 1) % count]?.images[0]?.imageUrl : undefined
  useEffect(() => {
    if (!inView || !nextImage) return
    const image = new Image()
    image.src = nextImage
  }, [inView, nextImage])

  if (!active) return null

  function content(product: CatalogueProduct, current = false) {
    const first = inventory
      ? product.variants[0]
      : product.variants.find(v => v.available !== false)
    const image = product.images[0]?.imageUrl ?? ''
    return (
      <>
        <span className="mns-oil-portrait">
          <ProductImage key={image} src={image} alt="" eager />
        </span>
        <span className="mns-oil-copy">
          <span className="mns-oil-kicker">MANA NELA SIRI</span>
          <strong className="mns-oil-name">{oilDisplayName(product)}</strong>
          <span className="mns-oil-price" id={current ? priceId : undefined}>
            {first ? (
              <>
                <b>
                  {formatINR(
                    inventory
                      ? inventory[first.id].pricePaise
                      : first.pricePaise,
                  )}
                </b>
                {' / '}
                {first.packLabel}
                {inventory && ' demo'}
              </>
            ) : (
              'Unavailable'
            )}
          </span>
          <span className="mns-oil-cta">
            View product <ArrowRight size={18} aria-hidden="true" />
          </span>
        </span>
      </>
    )
  }

  return (
    <div
      ref={region}
      className="mns-home-carousel"
      role="region"
      aria-roledescription="carousel"
      aria-label="Our oils carousel"
      data-active-product={active.id}
      data-autoplay={auto}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse') setHovered(true)
      }}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={event => {
        if (!(event.target as HTMLElement).closest('.mns-oil-play'))
          setFocused(true)
      }}
      onBlurCapture={event => {
        if (
          !event.currentTarget.contains(event.relatedTarget) ||
          (event.relatedTarget instanceof HTMLElement &&
            event.relatedTarget.closest('.mns-oil-play'))
        )
          setFocused(false)
      }}
    >
      <div
        className="mns-oil-stage"
        onPointerMove={event => {
          if (
            event.pointerType !== 'mouse' ||
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
          )
            return
          const el = event.currentTarget
          const rect = el.getBoundingClientRect()
          if (!rect.width || !rect.height) return
          const x = Math.max(
            0,
            Math.min(1, (event.clientX - rect.left) / rect.width),
          )
          const y = Math.max(
            0,
            Math.min(1, (event.clientY - rect.top) / rect.height),
          )
          el.style.setProperty('--mns-hover-x', `${x * 100}%`)
          el.style.setProperty('--mns-hover-y', `${y * 100}%`)
          el.style.setProperty('--mns-tilt-x', `${(0.5 - y) * 5}deg`)
          el.style.setProperty('--mns-tilt-y', `${(x - 0.5) * 7}deg`)
        }}
        onPointerLeave={event => {
          for (const name of [
            '--mns-hover-x',
            '--mns-hover-y',
            '--mns-tilt-x',
            '--mns-tilt-y',
          ])
            event.currentTarget.style.removeProperty(name)
        }}
        data-direction={position.direction === 1 ? 'next' : 'previous'}
        onTouchStart={event => {
          const point = event.touches[0]
          touch.current =
            event.touches.length === 1
              ? { x: point.clientX, y: point.clientY }
              : null
        }}
        onTouchCancel={() => {
          touch.current = null
        }}
        onTouchEnd={event => {
          const start = touch.current
          touch.current = null
          if (!start || count < 2) return
          const point = event.changedTouches[0]
          const dx = point.clientX - start.x
          const dy = point.clientY - start.y
          if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            suppressClick.current = Date.now() + 500
            move(dx < 0 ? 1 : -1)
          }
        }}
      >
        {!reduced && previous && previous.id !== active.id && (
          <div
            key={'out-' + position.revision}
            className="mns-oil-slide mns-oil-out"
            aria-hidden="true"
          >
            {content(previous)}
          </div>
        )}
        <button
          key={active.id + '-' + position.revision}
          type="button"
          className={
            'mns-oil-slide mns-oil-current' +
            (position.revision && !reduced ? ' mns-oil-in' : '')
          }
          aria-label={'View ' + oilDisplayName(active)}
          aria-describedby={priceId}
          onClick={() => {
            if (Date.now() >= suppressClick.current) onOpen(active.id)
          }}
        >
          {content(active, true)}
        </button>
      </div>
      {count > 1 && (
        <div className="mns-oil-controls">
          <span className="mns-oil-progress" aria-hidden="true">
            <span key={position.revision + '-' + auto} />
          </span>
          <button
            type="button"
            className="mns-oil-arrow"
            aria-label="Previous oil"
            onClick={() => move(-1)}
          >
            <ChevronLeft size={21} aria-hidden="true" />
          </button>
          <div className="mns-oil-dots" role="group" aria-label="Choose an oil">
            {items.map((product, i) => (
              <button
                key={product.id}
                type="button"
                aria-label={'Show ' + oilDisplayName(product)}
                aria-current={i === index ? 'true' : undefined}
                onClick={() => move(i < index ? -1 : 1, i)}
              >
                <span />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="mns-oil-arrow"
            aria-label="Next oil"
            onClick={() => move(1)}
          >
            <ChevronRight size={21} aria-hidden="true" />
          </button>
          {!reduced && (
            <button
              type="button"
              className="mns-oil-play"
              aria-label={playing ? 'Pause carousel' : 'Play carousel'}
              onClick={() => setPlaying(value => !value)}
            >
              {playing ? (
                <Pause size={16} aria-hidden="true" />
              ) : (
                <Play size={16} aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      )}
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
            Traditionally Extracted | Yedu Ganuga | Natural Process
            <br />
            Packed with care in Tins – No Plastic Bottles!
            <br />
            Free Shipping on Orders Above ₹1,000
            <br />
            From our NelaSiri to your homes, for health!
            <br />
            <small>
              Free shipping on eligible services. Bottle images are demos. Tin
              photographs await client approval.
            </small>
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
      <section
        className="mns-client-banner"
        aria-label="Mana Nela Siri brand banner"
      >
        <img
          src={import.meta.env.BASE_URL + 'brand/mns-client-banner.webp'}
          alt="Mana Nela Siri Organic Oils promotional banner: traditional oil extraction, Pure by Nature, Healthy by Choice."
          width={1672}
          height={941}
          loading="eager"
          fetchPriority="high"
          decoding="async"
        />
      </section>
      <section className="discovery">
        <div className="section-heading">
          <h2>Our oils</h2>
          <button className="text-button" onClick={shop}>
            Shop all oils <ArrowRight size={17} />
          </button>
        </div>
        <HomeOilCarousel items={items} inventory={inventory} onOpen={onOpen} />
      </section>
      <section
        className="mns-oil-journey"
        aria-label="The journey of every drop"
      >
        <img
          src={import.meta.env.BASE_URL + 'brand/mns-oil-journey.webp'}
          alt="Illustrated oil journey: from nature and selected seeds through traditional Yedu Ganuga extraction to tin packaging."
          width={2172}
          height={724}
          loading="lazy"
          decoding="async"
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
