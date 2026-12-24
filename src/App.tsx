import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, ArrowRight, ShoppingBag, Search, Plus, Minus,
  Trash2, Package, LayoutDashboard, ShoppingCart,
  Boxes, LogOut, CheckCircle2
} from 'lucide-react'

import type { DemoCartItem, DemoProduct, Paise } from './commerce'
import { formatINR, rupeesToPaise } from './currency'

// Keep existing browser storage compatible with rupee-based demo data.
type StoredProduct = Omit<DemoProduct, 'pricePaise'> & { price: number }
type StoredOrder = Omit<Order, 'totalPaise'> & { total: number }

const assetUrl = (path: string) => {
  const base = import.meta.env.BASE_URL
  const cleanPath = path.replace(/^\/+/, '')
  return path.startsWith(base) ? path : `${base}${cleanPath}`
}

type Order = {
  id: string
  date: string
  customer: string
  phone: string
  address: string
  items: DemoCartItem[]
  totalPaise: Paise
  status: string
  payment: string
}

const optimizedImage = (path: string) => {
  const filename = path.split('/').pop() || ''
  const files: Record<string, string> = {
    'sunflower-oil.png': 'sunflower-oil.webp',
    'pure-peanut-oil.png': 'pure-peanut-oil.webp',
    'kusuma-oil.png': 'kusuma-oil.webp',
    'coconut-oil.png': 'coconut-oil.webp',
    'sesame-oil.png': 'sesame-oil.webp',
    'sunflower-oil.webp': 'sunflower-oil.webp',
    'pure-peanut-oil.webp': 'pure-peanut-oil.webp',
    'kusuma-oil.webp': 'kusuma-oil.webp',
    'coconut-oil.webp': 'coconut-oil.webp',
    'sesame-oil.webp': 'sesame-oil.webp'
  }

  return files[filename]
    ? assetUrl(`/optimized/${files[filename]}`)
    : assetUrl(path)
}
const initialProducts: StoredProduct[] = [
  { id: 'sunflower', name: 'Sunflower Oil', tag: 'SUNFLOWER OIL', subtitle: 'A golden addition to your kitchen.', image: assetUrl('/optimized/sunflower-oil.webp'), price: 220, stock: 30 },
  { id: 'peanut', name: 'Pure Peanut Oil', tag: 'GROUNDNUT OIL', subtitle: 'Groundnut oil from the goodness of the earth.', image: assetUrl('/optimized/pure-peanut-oil.webp'), price: 260, stock: 25 },
  { id: 'kusuma', name: 'Kusuma Oil', tag: 'SAFFLOWER OIL', subtitle: 'Discover our Kusuma oil offering.', image: assetUrl('/optimized/kusuma-oil.webp'), price: 280, stock: 20 },
  { id: 'coconut', name: 'Coconut Oil', tag: 'COCONUT OIL', subtitle: 'A familiar favourite from nature.', image: assetUrl('/optimized/coconut-oil.webp'), price: 300, stock: 22 },
  { id: 'sesame', name: 'Sesame Oil', tag: 'GINGELLY OIL', subtitle: 'A traditional oil for everyday kitchens.', image: assetUrl('/optimized/sesame-oil.webp'), price: 320, stock: 18 },
]

const read = <T,>(key: string, fallback: T): T => {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) as T : fallback
  } catch { return fallback }
}

type Screen = 'home' | 'products' | 'detail' | 'cart' | 'checkout' | 'success' | 'orders' | 'admin'

export default function App() {
  const [screen, setScreen] = useState<Screen>('home')
  const [products, setProducts] = useState<DemoProduct[]>(() =>
    read('mns-products', initialProducts).map(({ price, ...p }) => ({
      ...p, image: optimizedImage(p.image), pricePaise: rupeesToPaise(price),
    }))
  )
  const [cart, setCart] = useState<DemoCartItem[]>(() => read('mns-cart', []))
  const [orders, setOrders] = useState<Order[]>(() =>
    read<StoredOrder[]>('mns-orders', []).map(({ total, ...order }) => ({
      ...order, totalPaise: rupeesToPaise(total),
    }))
  )
  const [active, setActive] = useState('sunflower')
  const [galleryIndex, setGalleryIndex] = useState(0)
  const [flyingBottle, setFlyingBottle] = useState<{
    image: string
    startX: number
    startY: number
    moveX: number
    moveY: number
    key: number
  } | null>(null)

  const [cartPulse, setCartPulse] = useState(false)
  const [miniCartOpen, setMiniCartOpen] = useState(false)
  const [lastAdded, setLastAdded] = useState<{ productId: string; pack: string } | null>(null)
  const [search, setSearch] = useState('')
  const [adminLogged, setAdminLogged] = useState(false)
  const [adminPassword, setAdminPassword] = useState('')
  const [customer, setCustomer] = useState({ name: '', phone: '', address: '', city: '', pincode: '' })
  const [payment, setPayment] = useState('Cash on delivery')
  const [lastOrder, setLastOrder] = useState<Order | null>(null)
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editPrice, setEditPrice] = useState('')
  const [editStock, setEditStock] = useState('')

  useEffect(() => {
    const stored = products.map(({ pricePaise, ...rest }) => ({ ...rest, price: pricePaise / 100 }))
    localStorage.setItem('mns-products', JSON.stringify(stored))
  }, [products])
  useEffect(() => { localStorage.setItem('mns-cart', JSON.stringify(cart)) }, [cart])
  useEffect(() => {
    const stored = orders.map(({ totalPaise, ...rest }) => ({ ...rest, total: totalPaise / 100 }))
    localStorage.setItem('mns-orders', JSON.stringify(stored))
  }, [orders])

  const product = products.find(p => p.id === active) || products[0]
  const lastAddedProduct = lastAdded
    ? products.find(p => p.id === lastAdded.productId)
    : undefined
  const lastAddedQuantity = lastAdded
    ? cart.find(x => x.productId === lastAdded.productId && x.pack === lastAdded.pack)?.quantity ?? 1
    : 1

  useEffect(() => {
    setGalleryIndex(0)
  }, [product?.id])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setGalleryIndex(current => current === 0 ? 1 : 0)
    }, 6000)

    return () => window.clearInterval(timer)
  }, [product?.id])
  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  const cartTotalPaise = cart.reduce((sum, item) => {
    const p = products.find(x => x.id === item.productId)
    return sum + (p ? p.pricePaise * item.quantity * (item.pack === '1 litre' ? 2 : 1) : 0)
  }, 0)
  const filtered = useMemo(() => products.filter(p => `${p.name} ${p.tag}`.toLowerCase().includes(search.toLowerCase())), [products, search])

  const go = (next: Screen) => { setScreen(next); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const add = (id: string, pack = '500 ml', source?: HTMLElement) => {
    const p = products.find(x => x.id === id)
    if (!p) return

    const currentQuantity = cart
      .filter(x => x.productId === id)
      .reduce((sum, x) => sum + x.quantity, 0)

    if (currentQuantity >= p.stock) {
      setNotice('Sorry, available stock limit reached.')
      window.setTimeout(() => setNotice(''), 2500)
      return
    }

    if (source && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const cartTarget = document.querySelector<HTMLElement>(
        '.icon-action[aria-label="Shopping cart"]'
      )

      if (cartTarget) {
        const from = source.getBoundingClientRect()
        const to = cartTarget.getBoundingClientRect()

        setFlyingBottle({
          image: p.image,
          startX: from.left + from.width / 2,
          startY: from.top + from.height / 2,
          moveX: to.left + to.width / 2 - (from.left + from.width / 2),
          moveY: to.top + to.height / 2 - (from.top + from.height / 2),
          key: Date.now()
        })

        window.setTimeout(() => setFlyingBottle(null), 950)

        setCartPulse(true)
        window.setTimeout(() => setCartPulse(false), 700)
      }
    }
    setCart(old => {
      const found = old.find(x => x.productId === id && x.pack === pack)
      return found
        ? old.map(x => x.productId === id && x.pack === pack
          ? { ...x, quantity: x.quantity + 1 }
          : x)
        : [...old, { productId: id, quantity: 1, pack }]
    })

    setLastAdded({ productId: id, pack })
    setMiniCartOpen(true)
    window.setTimeout(() => setMiniCartOpen(false), 4500)

    setNotice('Added to your shopping bag')
    window.setTimeout(() => setNotice(''), 2200)
  }

  const changeQty = (id: string, pack: string, delta: number) => {
    if (delta > 0) {
      const p = products.find(x => x.id === id)
      const currentQuantity = cart
        .filter(x => x.productId === id)
        .reduce((sum, x) => sum + x.quantity, 0)

      if (!p || currentQuantity + delta > p.stock) {
        setNotice('Sorry, available stock limit reached.')
        window.setTimeout(() => setNotice(''), 2500)
        return
      }
    }

    setCart(old => old
      .map(x => x.productId === id && x.pack === pack
        ? { ...x, quantity: x.quantity + delta }
        : x)
      .filter(x => x.quantity > 0))
  }

  const remove = (id: string, pack: string) =>
    setCart(old => old.filter(x => !(x.productId === id && x.pack === pack)))
  const placeOrder = (e: React.FormEvent) => {
    e.preventDefault()

    if (
      !cart.length ||
      !customer.name.trim() ||
      !/^[6-9]\d{9}$/.test(customer.phone) ||
      !customer.address.trim() ||
      !/^\d{6}$/.test(customer.pincode)
    ) {
      setNotice('Please check all required delivery details.')
      window.setTimeout(() => setNotice(''), 2500)
      return
    }

    // Aggregate quantities for each product.
    // Each selected pack counts as one stock unit.
    const quantities = cart.reduce<Record<string, number>>((result, item) => {
      result[item.productId] = (result[item.productId] || 0) + item.quantity
      return result
    }, {})

    // Final stock validation before accepting the order.
    const unavailable = Object.entries(quantities).some(([id, quantity]) => {
      const p = products.find(x => x.id === id)
      return !p || quantity > p.stock
    })

    if (unavailable) {
      setNotice('Stock changed. Please review your shopping bag.')
      window.setTimeout(() => setNotice(''), 3000)
      return
    }

    const order: Order = {
      id: `MNS-${Date.now().toString().slice(-8)}`,
      date: new Date().toLocaleString('en-IN'),
      customer: customer.name,
      phone: customer.phone,
      address: `${customer.address}, ${customer.city}, ${customer.pincode}`,
      items: cart,
      totalPaise: cartTotalPaise,
      status: 'Placed',
      payment: payment === 'Cash on delivery'
        ? 'COD (demo)'
        : 'Online payment (simulated)',
    }

    // Deduct inventory only after all checks pass.
    setProducts(old => old.map(p => ({
      ...p,
      stock: Math.max(0, p.stock - (quantities[p.id] || 0))
    })))

    setOrders(old => [order, ...old])
    setLastOrder(order)
    setCart([])
    go('success')
  }
  const updateStatus = (id: string, status: string) => setOrders(old => old.map(o => o.id === id ? { ...o, status } : o))
  const saveProduct = (id: string) => {
    const price = Number(editPrice), stock = Number(editStock)
    if (!Number.isFinite(price) || price < 1 || !Number.isInteger(stock) || stock < 0) return
    setProducts(old => old.map(p => p.id === id ? { ...p, pricePaise: rupeesToPaise(price), stock } : p))
    setEditing(null)
  }

  const header = (
    <header className="topbar">
      <button className="brand" onClick={() => go('home')}>
        <img className="brand-logo" src={assetUrl("/optimized/logo.webp")} alt="Mana Nela Siri" loading="eager" decoding="async" fetchPriority="high" />
        <span className="brand-copy"><strong>MANA NELA SIRI</strong><small>మన నేల సిరి · THE RICHNESS OF OUR SOIL</small></span>
      </button>
      <nav className="desktop-nav">
        <button onClick={() => go('home')}>Our story</button>
        <button onClick={() => go('products')}>Explore oils</button>
        <button onClick={() => go('orders')}>My orders</button>
      </nav>
      <div className="header-actions">
        <button className={`icon-action ${cartPulse ? 'cart-arrival' : ''}`} aria-label="Shopping cart" onClick={() => go('cart')}><ShoppingBag size={19}/><span>{cartCount}</span></button>
        <button className="icon-action" onClick={() => go('admin')} aria-label="Admin"><LayoutDashboard size={19}/></button>
      </div>
    </header>
  )

  const footer = <footer className="bottom-bar"><span>© MANA NELA SIRI</span><span>THE RICHNESS OF OUR SOIL</span><button onClick={() => go('products')}>EXPLORE COLLECTION <ArrowRight size={14}/></button></footer>

  return (
    <main className="app-shell">
      {header}
      {notice && <div className="mns-toast">{notice}</div>}

      {miniCartOpen && lastAddedProduct && (
        <aside className="mns-mini-cart" role="status" aria-live="polite">
          <div className="mns-mini-cart-heading">
            <span><CheckCircle2 size={17} /> ADDED TO YOUR BAG</span>
            <button
              type="button"
              aria-label="Close mini cart"
              onClick={() => setMiniCartOpen(false)}
            >×</button>
          </div>
          <div className="mns-mini-cart-product">
            <img src={lastAddedProduct.image} alt={lastAddedProduct.name} />
            <div>
              <strong>{lastAddedProduct.name}</strong>
              <span>{lastAdded?.pack} · Quantity {lastAddedQuantity}</span>
              <small>{formatINR(lastAddedProduct.pricePaise * (lastAdded?.pack === '1 litre' ? 2 : 1))} demo price</small>
            </div>
          </div>
          <div className="mns-mini-cart-footer">
            <span>{cartCount} item(s) in your bag</span>
            <strong>{formatINR(cartTotalPaise)}</strong>
          </div>
          <div className="mns-mini-cart-actions">
            <button type="button" onClick={() => { setMiniCartOpen(false); go('cart') }}>
              VIEW BAG
            </button>
            <button type="button" onClick={() => { setMiniCartOpen(false); go('checkout') }}>
              CHECKOUT <ArrowRight size={14} />
            </button>
          </div>
        </aside>
      )}

      {screen === 'home' && <>
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span/> FROM OUR LAND, WITH LOVE</div>
            <p className="hero-kicker">A LEGACY ROOTED IN THE EARTH</p>
            <h1>Pure roots.<br/><em>Pure goodness.</em></h1>
            <p className="hero-description">Celebrating the richness of our soil through traditional oils, thoughtful craftsmanship and the goodness of nature.</p>
            <div className="hero-buttons"><button className="primary-button" onClick={() => go('products')}>Discover our oils <ArrowRight size={17}/></button><button className="text-button" onClick={() => go('products')}>Explore the collection</button></div>
            <div className="hero-footnote">🌿 INSPIRED BY THE LAND. MADE WITH TRADITION.</div>
          </div>
          <div className="hero-art basava-hero"><div className="art-glow"/><div className="basava-artwork-wrap"><img className="basava-artwork" src={assetUrl("/optimized/basava-hero.webp")} alt="Basava, the traditional bull of Mana Nela Siri" loading="eager" decoding="async" fetchPriority="high"/></div></div>
          <div className="hero-side-label">NATURE · HERITAGE · PURITY</div>
        </section>
        <section className="mns-home-strip"><div><span>OUR COLLECTION</span><h2>From nature, for your home.</h2></div><button className="primary-button" onClick={() => go('products')}>Shop all oils <ArrowRight size={16}/></button></section>
        <section className="mns-mini-grid">{products.slice(0, 3).map(p => <button className="mns-mini-card" key={p.id} onClick={() => {setActive(p.id);go('detail')}}><img src={p.image} alt={p.name} loading="lazy" decoding="async"/><strong>{p.name}</strong><span>Explore product →</span></button>)}</section>
      </>}

      {screen === 'products' && <section className="collection-screen">
        <div className="showroom-heading"><div><div className="eyebrow"><span/> THE MANA NELA SIRI COLLECTION</div><h1>Discover the <em>goodness.</em></h1><p>Explore our traditional oil collection.</p></div><span className="collection-count">05 PRODUCTS</span></div>
        <label className="mns-search"><Search size={18}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search oils..."/></label>
        <div className="product-grid">
          {filtered.map((p) => (
            <button
              className="collection-card"
              key={p.id}
              onClick={() => {
                setActive(p.id)
                go('detail')
              }}
            >
              <span className="collection-image-wrap">
                <img src={p.image} alt={p.name} loading="lazy" decoding="async" />
              </span>
              <span className="collection-card-info">
                <span className="collection-card-tag">{p.tag}</span>
                <strong>{p.name}</strong>
                <b>{formatINR(p.pricePaise)} <small>/ 500 ml demo</small></b>
                <span className="collection-card-link">
                  VIEW PRODUCT <ArrowRight size={14} />
                </span>
              </span>
            </button>
          ))}
        </div>
        {!filtered.length && <p>No matching products found.</p>}
      </section>}

      {screen === 'detail' && product && <section className="product-detail-screen">
        <button className="back-to-collection" onClick={() => go('products')}><ArrowLeft size={16}/> BACK TO COLLECTION</button>
        <div className="detail-layout"><div className="detail-image-panel">
          <div className="gallery-image-stage" key={`${product.id}-${galleryIndex}`}>
            <img
              src={galleryIndex === 0 ? product.image : assetUrl(`/nutrients/${product.id}-nutrients.svg`)}
              alt={galleryIndex === 0 ? product.name : `${product.name} nutrient information`}
            />
          </div>
          <div className="gallery-top-label">{galleryIndex === 0 ? 'THE PRODUCT' : 'NUTRIENT PROFILE'}</div>
          <div className="gallery-bottom-controls">
            <button type="button" aria-label="Previous product image" onClick={() => setGalleryIndex(current => current === 0 ? 1 : 0)}><ArrowLeft size={17}/></button>
            <div className="gallery-indicators">
              <button type="button" className={galleryIndex === 0 ? 'active' : ''} aria-label="Show product image" onClick={() => setGalleryIndex(0)} />
              <button type="button" className={galleryIndex === 1 ? 'active' : ''} aria-label="Show nutrient image" onClick={() => setGalleryIndex(1)} />
            </div>
            <span className="gallery-timer" key={galleryIndex}><span /></span>
            <button type="button" aria-label="Next product image" onClick={() => setGalleryIndex(current => current === 0 ? 1 : 0)}><ArrowRight size={17}/></button>
          </div>
        </div><div className="detail-copy">
          <span className="product-tag">{product.tag}</span><h1>{product.name}</h1><p>{product.subtitle}</p><div className="product-rule"/>
          <div className="detail-fact"><span>500 ML</span><strong>{formatINR(product.pricePaise)} <small>(demo price)</small></strong></div>
          <div className="detail-fact"><span>1 LITRE</span><strong>{formatINR(product.pricePaise * 2)} <small>(demo price)</small></strong></div>
          <p className="detail-note">Demonstration prices and pack sizes only. Confirm actual prices and availability before launch.</p>
          <div className="mns-buy-row"><button className="primary-button" onClick={e => add(product.id, '500 ml', e.currentTarget)}>Add 500 ml <ShoppingBag size={16}/></button><button className="primary-button" onClick={e => add(product.id, '1 litre', e.currentTarget)}>Add 1 litre <Plus size={16}/></button></div>
          <div className="product-controls"><button onClick={() => setActive(products[(products.findIndex(p => p.id === active) + products.length - 1) % products.length].id)}><ArrowLeft size={18}/></button><span>{products.findIndex(p => p.id === active) + 1} — 05</span><button onClick={() => setActive(products[(products.findIndex(p => p.id === active) + 1) % products.length].id)}><ArrowRight size={18}/></button></div>
        </div></div>
      </section>}

      {screen === 'cart' && <section className="mns-page"><button className="back-to-collection" onClick={() => go('products')}><ArrowLeft size={16}/> CONTINUE SHOPPING</button><h1>Your <em>shopping bag.</em></h1>
        {!cart.length ? <div className="mns-empty"><ShoppingCart size={40}/><h2>Your bag is empty</h2><button className="primary-button" onClick={() => go('products')}>Explore oils</button></div> : <>
          <div className="mns-cart-list">{cart.map(item => {const p = products.find(x => x.id === item.productId);if(!p)return null;const pricePaise=p.pricePaise*(item.pack==='1 litre'?2:1);return <div className="mns-cart-item" key={item.productId+item.pack}><img src={p.image} alt={p.name} loading="lazy" decoding="async"/><div><strong>{p.name}</strong><span>{item.pack} · {formatINR(pricePaise)} demo</span><div className="mns-qty"><button onClick={() => changeQty(item.productId,item.pack,-1)}><Minus size={14}/></button><b>{item.quantity}</b><button onClick={() => changeQty(item.productId,item.pack,1)}><Plus size={14}/></button></div></div><strong>{formatINR(pricePaise*item.quantity)}</strong><button aria-label="Remove item" onClick={() => remove(item.productId,item.pack)}><Trash2 size={17}/></button></div>})}</div>
          <div className="mns-summary"><span>Demo subtotal</span><strong>{formatINR(cartTotalPaise)}</strong><p>Delivery charges are not included in this demonstration.</p><button className="primary-button" onClick={() => go('checkout')}>Proceed to checkout <ArrowRight size={16}/></button></div>
        </>}
      </section>}

      {screen === 'checkout' && <section className="mns-page"><button className="back-to-collection" onClick={() => go('cart')}><ArrowLeft size={16}/> BACK TO BAG</button><h1>Delivery <em>details.</em></h1><form className="mns-form" onSubmit={placeOrder}>
        <label>Full name<input required value={customer.name} onChange={e => setCustomer({...customer,name:e.target.value})}/></label>
        <label>Mobile number<input required inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} value={customer.phone} onChange={e => setCustomer({...customer,phone:e.target.value})} placeholder="10-digit mobile number"/></label>
        <label>Delivery address<textarea required value={customer.address} onChange={e => setCustomer({...customer,address:e.target.value})}/></label>
        <div className="mns-form-row"><label>City<input required value={customer.city} onChange={e => setCustomer({...customer,city:e.target.value})}/></label><label>PIN code<input required pattern="[0-9]{6}" maxLength={6} value={customer.pincode} onChange={e => setCustomer({...customer,pincode:e.target.value})}/></label></div>
        <label>Demo payment method<select value={payment} onChange={e => setPayment(e.target.value)}><option>Cash on delivery</option><option>Simulated online payment</option></select></label>
        <div className="mns-summary"><span>Total (demo)</span><strong>{formatINR(cartTotalPaise)}</strong><p>No real payment will be collected.</p><button className="primary-button" type="submit">Place demo order <ArrowRight size={16}/></button></div>
      </form></section>}

      {screen === 'success' && lastOrder && <section className="mns-page mns-success"><CheckCircle2 size={54}/><p className="eyebrow">ORDER CONFIRMED · DEMO</p><h1>Thank you, <em>{lastOrder.customer.trim().split(/\s+/)[0]}.</em></h1><p>Your demonstration order has been created successfully.</p><div className="mns-order-ticket"><span>ORDER NUMBER</span><strong>{lastOrder.id}</strong><span>ORDER TOTAL</span><strong>{formatINR(lastOrder.totalPaise)}</strong><span>PAYMENT</span><strong>{lastOrder.payment}</strong></div><button className="primary-button" onClick={() => go('orders')}>View my orders <ArrowRight size={16}/></button><button className="text-button" onClick={() => go('products')}>Continue shopping</button></section>}

      {screen === 'orders' && <section className="mns-page"><h1>My <em>orders.</em></h1><p>Demo orders placed in this browser.</p>{orders.length ? orders.map(o => <article className="mns-order-card" key={o.id}><div><strong>{o.id}</strong><span>{o.date}</span><span>{o.customer} · {o.phone}</span><span>{o.items.length} line item(s)</span></div><div><strong>{formatINR(o.totalPaise)}</strong><span className="mns-status">{o.status}</span></div></article>) : <div className="mns-empty"><Package size={38}/><h2>No orders yet</h2><button className="primary-button" onClick={() => go('products')}>Start shopping</button></div>}</section>}

      {screen === 'admin' && <section className="mns-page mns-admin">
        {!adminLogged ? <div className="mns-login"><LayoutDashboard size={36}/><h1>Store <em>administration.</em></h1><p>Demonstration access only. Default password: <b>admin123</b></p><form onSubmit={e => {e.preventDefault();if(adminPassword==='admin123')setAdminLogged(true);else setNotice('Incorrect demo password')}}><label>Demo password<input type="password" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} required/></label><button className="primary-button">Enter dashboard <ArrowRight size={16}/></button></form></div> : <>
          <div className="mns-admin-head"><div><span className="eyebrow">STORE CONTROL CENTRE</span><h1>Admin <em>dashboard.</em></h1></div><button className="text-button" onClick={() => {setAdminLogged(false);setAdminPassword('')}}><LogOut size={16}/> Sign out</button></div>
          <div className="mns-stats"><div><ShoppingBag/><span>Orders</span><strong>{orders.length}</strong></div><div><Boxes/><span>Products</span><strong>{products.length}</strong></div><div><LayoutDashboard/><span>Demo sales</span><strong>{formatINR(orders.reduce((s,o)=>s+o.totalPaise,0))}</strong></div></div>
          <h2>Product & inventory</h2><div className="mns-admin-products">{products.map(p => <div className="mns-admin-product" key={p.id}><img src={p.image} alt={p.name} loading="lazy" decoding="async"/><div><strong>{p.name}</strong><span>{formatINR(p.pricePaise)} / 500 ml · Stock {p.stock}</span></div>{editing===p.id ? <div className="mns-edit"><input aria-label="Demo price" type="number" min="1" value={editPrice} onChange={e=>setEditPrice(e.target.value)}/><input aria-label="Stock quantity" type="number" min="0" value={editStock} onChange={e=>setEditStock(e.target.value)}/><button onClick={()=>saveProduct(p.id)}>Save</button><button onClick={()=>setEditing(null)}>Cancel</button></div> : <button className="text-button" onClick={()=>{setEditing(p.id);setEditPrice(String(p.pricePaise / 100));setEditStock(String(p.stock))}}>Edit price / stock</button>}</div>)}</div>
          <h2>Customer orders</h2>{orders.length ? orders.map(o=><article className="mns-order-card" key={o.id}><div><strong>{o.id} · {o.customer}</strong><span>{o.phone} · {o.address}</span><span>{o.items.map(i=>`${products.find(p=>p.id===i.productId)?.name || i.productId} (${i.pack}) × ${i.quantity}`).join(', ')}</span><span>{o.payment}</span></div><div><strong>{formatINR(o.totalPaise)}</strong><select value={o.status} onChange={e=>updateStatus(o.id,e.target.value)}><option>Placed</option><option>Confirmed</option><option>Packing</option><option>Dispatched</option><option>Delivered</option><option>Cancelled</option></select></div></article>) : <p>No demo orders have been placed yet.</p>}
        </>}
      </section>}

      {screen !== 'home' && footer}
      {flyingBottle && <img
        key={flyingBottle.key}
        className="flying-oil-bottle"
        src={flyingBottle.image}
        alt=""
        aria-hidden="true"
        style={{
          left: flyingBottle.startX,
          top: flyingBottle.startY,
          '--bottle-x': `${flyingBottle.moveX}px`,
          '--bottle-y': `${flyingBottle.moveY}px`
        } as React.CSSProperties}
      />}
      <div className="mns-demo-note">DEMONSTRATION STORE · SAMPLE PRICES · NO REAL PAYMENTS</div>
    </main>
  )
}

