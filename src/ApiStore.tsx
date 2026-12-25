import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Search } from 'lucide-react'
import { Home, ProductGrid, ProductImage, SocialLinks } from './Storefront'
import type { CatalogueProduct } from './catalogue'
import { ProductUnavailable, readCatalogue } from './catalogueApi'
import { formatINR } from './currency'

function ProductDetail({ product }: { product: CatalogueProduct }) {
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
              : 'Catalogue only. Ordering is currently unavailable.'}
          </p>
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
}: {
  origin: string
  detail?: string
  shop: () => void
  collection: boolean
}) {
  const [result, setResult] = useState<Result>('loading')
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    readCatalogue(origin, signal, detail)
      .then(catalogue => {
        if (!signal.aborted) setResult(catalogue.products)
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setResult(
            error instanceof ProductUnavailable ? 'unavailable' : 'error',
          )
      })
    return () => controller.abort()
  }, [origin, detail, attempt])

  if (result === 'loading')
    return (
      <div className="mns-empty" role="status">
        Loading catalogue…
      </div>
    )
  if (typeof result === 'string' || !result.length)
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
  if (detail) return <ProductDetail product={result[0]} />
  const onOpen = (id: string) => {
    const product = result.find(p => p.id === id)
    if (product) window.location.assign('?product=' + product.slug)
  }
  if (!collection) return <Home items={result} onOpen={onOpen} shop={shop} />
  const filtered = result.filter(p =>
    p.name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="collection-screen">
      <div className="showroom-heading">
        <h1>Our oils</h1>
      </div>
      <label className="mns-search">
        <Search size={18} />
        <input
          aria-label="Search oils"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search oils..."
        />
      </label>
      <ProductGrid items={filtered} onOpen={onOpen} />
      {!filtered.length && (
        <div className="mns-empty" role="status">
          No matching oils{' '}
          <button className="text-button" onClick={() => setQuery('')}>
            Clear search
          </button>
        </div>
      )}
    </section>
  )
}

export function ApiStore({ origin }: { origin: string }) {
  const params = new URLSearchParams(window.location.search)
  const detail = params.get('product') ?? undefined
  const collection = params.has('shop')
  const shop = () => window.location.assign('?shop')
  const home = () => window.location.assign(window.location.pathname)
  return (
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
          </nav>
        </header>
        {detail !== undefined && (
          <button className="back-to-collection" onClick={shop}>
            <ArrowLeft size={16} /> Back to collection
          </button>
        )}
        <CatalogueView
          origin={origin}
          detail={detail}
          shop={shop}
          collection={collection}
        />
        <footer className="bottom-bar">
          <span>&copy; MANA NELA SIRI</span>
          <button onClick={shop}>Shop oils</button>
          <SocialLinks />
        </footer>
      </main>
    </div>
  )
}
