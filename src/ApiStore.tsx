import { CatalogueSeo } from './CatalogueSeo'
import { Profiles, usePublicSettings } from './publicSettings'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Search, ShoppingBag } from 'lucide-react'
import { Home, ProductGrid, ProductImage, SocialLinks } from './Storefront'
import type { CatalogueProduct } from './catalogue'
import {
  ProductUnavailable,
  readCatalogue,
  readPublicCategories,
  type PublicCategory,
} from './catalogueApi'
import { formatINR } from './currency'
import { MyOrders } from './MyOrders'

import { ApiBag } from './ApiBag'
import { useApiCart, type ApiCart } from './useApiCart'

function ProductDetail({
  product,
  cart,
  refresh,
}: {
  product: CatalogueProduct
  cart: ApiCart
  refresh: (items: readonly CatalogueProduct[]) => void
}) {
  const [index, setIndex] = useState(0)
  const [choice, setChoice] = useState('')
  const image = product.images[index]
  const selected =
    product.variants.find(v => v.id === choice) ??
    product.variants.find(v => v.available !== false) ??
    product.variants[0]
  const count = product.images.length
  return (
    <section className="product-detail-screen">
      <div className="detail-layout">
        <div className="detail-image-panel">
          <div className="gallery-image-stage" key={index}>
            <ProductImage
              src={image?.imageUrl ?? ''}
              alt={image?.altText ?? product.name}
            />
          </div>
          {count > 1 && (
            <div className="gallery-bottom-controls">
              <button
                aria-label="Previous product image"
                onClick={() => setIndex((index + count - 1) % count)}
              >
                <ArrowLeft />
              </button>
              <span>
                {index + 1} / {count}
              </span>
              <button
                aria-label="Next product image"
                onClick={() => setIndex((index + 1) % count)}
              >
                <ArrowRight />
              </button>
            </div>
          )}
        </div>
        <div className="detail-copy">
          <span className="eyebrow">
            <span />
            Oil collection
          </span>
          <h1>{product.name}</h1>
          <p>
            Packed with care in Tins – No Plastic Bottles! Bottle images are
            demos. Tin photographs await client approval.
          </p>
          <p>Free Shipping on Orders Above ₹1,000 on eligible services.</p>
          <p>{product.description}</p>
          <div className="product-rule" />
          {selected && (
            <div className="detail-fact">
              <label>
                Pack size{' '}
                <select
                  value={selected.id}
                  onChange={e => setChoice(e.target.value)}
                >
                  {product.variants.map(v => (
                    <option key={v.id} value={v.id}>
                      {v.packLabel}
                    </option>
                  ))}
                </select>
              </label>
              <strong aria-live="polite">
                {formatINR(selected.pricePaise)}
              </strong>
            </div>
          )}
          <p className="detail-note" role="status">
            {!selected || selected.available === false
              ? 'Unavailable'
              : 'In stock'}
          </p>
          {selected && (
            <div className="mns-buy-row">
              <button
                className="primary-button"
                disabled={cart.blocked || selected.available === false}
                onClick={() => void cart.add(selected, refresh)}
              >
                Add {selected.packLabel} <ShoppingBag size={16} />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

type Result = readonly CatalogueProduct[] | 'loading' | 'error' | 'unavailable'

function CatalogueView({
  origin,
  detail,
  shop,
  collection,
  cart,
  bag,
}: {
  cart: ApiCart
  bag: boolean
  origin: string
  detail?: string
  shop: () => void
  collection: boolean
}) {
  const [result, setResult] = useState<Result>('loading')
  const [attempt, setAttempt] = useState(0)
  const [category, setCategory] = useState('')
  const [categories, setCategories] = useState<PublicCategory[]>([])
  const [query, setQuery] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    Promise.all([
      readCatalogue(origin, signal, detail),
      collection && !detail && !bag
        ? readPublicCategories(origin, signal)
        : Promise.resolve([]),
    ])
      .then(([catalogue, visibleCategories]) => {
        if (!signal.aborted) {
          setCategories(visibleCategories)
          setResult(catalogue.products)
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setResult(
            error instanceof ProductUnavailable ? 'unavailable' : 'error',
          )
      })
    return () => controller.abort()
  }, [origin, detail, attempt, collection, bag])

  if (result === 'loading')
    return (
      <div className="mns-empty" role="status">
        Loading catalogue…
      </div>
    )
  if (bag && typeof result !== 'string')
    return (
      <ApiBag
        origin={origin}
        cart={cart}
        products={result}
        refresh={setResult}
        shop={shop}
      />
    )
  if (typeof result === 'string' || (!result.length && (!collection || detail)))
    return (
      <div className="mns-empty" role="status">
        <h1>
          {result === 'unavailable'
            ? 'Product unavailable'
            : result === 'error'
              ? 'Unable to load the catalogue'
              : 'No products available'}
        </h1>
        <button
          className="text-button"
          onClick={() => {
            setResult('loading')
            setAttempt(n => n + 1)
          }}
        >
          Retry
        </button>
      </div>
    )
  if (detail)
    return (
      <>
        <CatalogueSeo item={result[0]} />
        <ProductDetail
          product={result[0]}
          cart={cart}
          refresh={items => {
            const updated = items.find(p => p.slug === detail)
            setResult(updated ? [updated] : 'unavailable')
          }}
        />
      </>
    )
  const onOpen = (id: string) => {
    const product = result.find(p => p.id === id)
    if (product) window.location.assign('?product=' + product.slug)
  }
  if (!collection) return <Home items={result} onOpen={onOpen} shop={shop} />
  const activeCategory =
    categories.find(c => c.id === category) ?? categories[0]
  const activeCategoryId = activeCategory?.id
  const filtered = result.filter(
    p =>
      p.category?.id === activeCategoryId &&
      !!activeCategoryId &&
      p.name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="collection-screen">
      {activeCategory && <CatalogueSeo item={activeCategory} />}
      <div className="showroom-heading">
        <h1>Our collection</h1>
      </div>
      <label className="mns-search">
        <Search size={18} />
        <input
          aria-label="Search products"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search products..."
        />
      </label>
      {categories.length > 0 && (
        <nav className="mns-category-tabs" aria-label="Product categories">
          {categories.map(item => (
            <button
              key={item.id}
              type="button"
              className="mns-category-tab"
              aria-pressed={activeCategoryId === item.id}
              onClick={() => {
                setCategory(item.id)
                setQuery('')
              }}
            >
              {item.name}
            </button>
          ))}
        </nav>
      )}
      <ProductGrid items={filtered} onOpen={onOpen} />
      {!filtered.length && (
        <div className="mns-empty" role="status">
          No products found in this category{' '}
          <button
            className="text-button"
            onClick={() => {
              setQuery('')
            }}
          >
            Clear search
          </button>
        </div>
      )}
    </section>
  )
}

export function ApiStore({ origin }: { origin: string }) {
  const params = new URLSearchParams(window.location.search)
  const cart = useApiCart(origin)
  const settings = usePublicSettings(origin)
  const bag = params.has('bag')
  const detail = bag ? undefined : (params.get('product') ?? undefined)
  useEffect(() => {
    function refresh(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload()
    }
    window.addEventListener('pageshow', refresh)
    return () => window.removeEventListener('pageshow', refresh)
  }, [])
  const collection = params.has('shop')
  const shop = () => window.location.assign('?shop')
  const home = () => window.location.assign(window.location.pathname)
  return (
    <Profiles.Provider value={settings?.links ?? []}>
      <div className="store-theme">
        <main className="app-shell">
          <header className="topbar">
            <button className="brand" onClick={home}>
              <img
                className="brand-logo"
                src={import.meta.env.BASE_URL + 'optimized/logo.webp'}
                alt="Mana Nela Siri"
              />
              <span className="brand-copy">
                <strong>MANA NELA SIRI</strong>
                <small>మన నేల సిరి · THE RICHNESS OF OUR SOIL</small>
              </span>
            </button>
            <nav className="desktop-nav" aria-label="Main">
              <button onClick={home}>Home</button>
              <button onClick={shop}>Shop oils</button>
              <button onClick={() => window.location.assign('?orders')}>
                My Orders
              </button>
            </nav>
            <div className="header-actions">
              <button
                className="icon-action"
                aria-label="Shopping cart"
                onClick={() => window.location.assign('?bag')}
              >
                <ShoppingBag size={19} />
                <span>
                  {cart.lines.reduce((sum, l) => sum + l.quantity, 0)}
                </span>
              </button>
            </div>
          </header>
          {detail !== undefined && (
            <button className="back-to-collection" onClick={shop}>
              <ArrowLeft size={16} /> Back to collection
            </button>
          )}
          {cart.message && (
            <p role="status" className="detail-note">
              {cart.message}
            </p>
          )}
          {settings === null && (
            <p role="status">Store information unavailable.</p>
          )}
          {params.has('orders') ? (
            <MyOrders origin={origin} />
          ) : (
            <>
              {!bag && !detail && !collection && settings?.homepage && (
                <p>{settings.homepage}</p>
              )}
              <CatalogueView
                cart={cart}
                bag={bag}
                origin={origin}
                detail={detail}
                shop={shop}
                collection={collection}
              />
            </>
          )}
          <footer className="bottom-bar">
            <span>
              &copy; {settings?.store ?? 'MANA NELA SIRI'}{' '}
              {[settings?.email, settings?.phone]
                .filter(Boolean)
                .join(' \u00b7 ')}
            </span>
            <button onClick={shop}>Shop oils</button>
            <a
              className="mns-owner-login"
              href={import.meta.env.BASE_URL + 'admin'}
            >
              <span role="img" aria-label="Owner login">
                &#x1FA94;
              </span>
            </a>
            <SocialLinks />
          </footer>
        </main>
      </div>
    </Profiles.Provider>
  )
}
