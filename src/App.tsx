import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, ShoppingBag, Search, Plus, Minus,
  Trash2, Package, LayoutDashboard, ShoppingCart,
  Boxes, LogOut, CheckCircle2
} from 'lucide-react'

import { DeliveryFields } from './DeliveryFields'
import { deliveryErrors, emptyDelivery } from './delivery'
import { restoreScreen, type Screen } from './navigation'
import { Home, ProductGrid, ProductImage, SocialLinks } from './Storefront'
import { bagSummary, canSupply, changeQuantity, resolveVariant, validSetting } from './cart'
import { demoProducts as products, productById } from './demoCatalogue'
import type { CartItem } from './commerce'
import { loadStore, persistStore, syntheticInventory, type DemoStore, type Order } from './demoStore'
import { formatINR, rupeesToPaise } from './currency'

const shippingNote = 'Shipping is payable on every order. The shipping charge is pending.'

const assetUrl = (path: string) => {
  const base = import.meta.env.BASE_URL
  const cleanPath = path.replace(/^\/+/, '')
  return path.startsWith(base) ? path : `${base}${cleanPath}`
}

function openDemo() {
  try {
    return { ...loadStore(localStorage), blocked: false }
  } catch {
    return {
      raw: null, blocked: true,
      data: { cart: [], orders: [], inventory: syntheticInventory(), warnings: [] } as DemoStore,
    }
  }
}

export default function App() {
  const shell = useRef<HTMLElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const [screen, setScreen] = useState<Screen>('home')
  const [store, setStore] = useState(openDemo)
  const { cart, orders, inventory, warnings } = store.data
  const [saveFailed, setSaveFailed] = useState(false)
  const save = (patch: Partial<DemoStore>) => {
    if (store.blocked) return false
    const data = { ...store.data, ...patch }
    try {
      const raw = persistStore(localStorage, store.raw, data)
      setStore({ raw, data, blocked: false })
      setSaveFailed(false)
      return true
    } catch {
      setSaveFailed(true)
      window.scrollTo({ top: 0 })
      return false
    }
  }
  const [active, setActive] = useState(products[0].id)
  const [selection, setSelection] = useState('')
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
  const [lastAdded, setLastAdded] = useState<CartItem | null>(null)
  const [search, setSearch] = useState('')
  const [adminLogged, setAdminLogged] = useState(false)
  const [adminPassword, setAdminPassword] = useState('')
  const [customer, setCustomer] = useState(emptyDelivery)
  const [attempted, setAttempted] = useState(false)
  const [lastOrder, setLastOrder] = useState<Order | null>(null)
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editPrice, setEditPrice] = useState('')
  const [editStock, setEditStock] = useState('')

  const product = products.find(p => p.id === active) || products[0]
  const selected = product.variants.find(v => v.id === selection) ?? product.variants[0]
  const unavailable = selected.available === false || inventory[selected.id].stock === 0
  const lastAddedProduct = lastAdded && productById(lastAdded.productId)
  const lastVariant = lastAdded && resolveVariant(lastAdded)
  const lastAddedQuantity = cart.find(x => x.variantId === lastVariant?.id)?.quantity

  useEffect(() => {
    setGalleryIndex(0)
  }, [product?.id])

  useEffect(() => {
    if (screen !== 'detail') return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let timer: number | undefined
    const syncTimer = () => {
      window.clearInterval(timer)
      if (motion.matches) return
      timer = window.setInterval(() => {
        setGalleryIndex(current => current === 0 ? 1 : 0)
      }, 6000)
    }
    syncTimer()
    motion.addEventListener('change', syncTimer)
    return () => {
      window.clearInterval(timer)
      motion.removeEventListener('change', syncTimer)
    }
  }, [product.id, screen])

  // Screen changes replace the focused control without a browser navigation.
  const previousView = useRef({ screen, adminLogged })
  useEffect(() => {
    const previous = previousView.current
    if (previous.screen === screen && previous.adminLogged === adminLogged) return
    previousView.current = { screen, adminLogged }
    const heading = shell.current?.querySelector('h1')
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
  }, [screen, adminLogged])

  useEffect(() => {
    if (!miniCartOpen) return
    const timer = window.setTimeout(() => {
      if (!shell.current?.querySelector('.mns-mini-cart:focus-within')) setMiniCartOpen(false)
    }, 4500)
    return () => window.clearTimeout(timer)
  }, [miniCartOpen, lastAdded])

  const closeMiniCart = () => {
    setMiniCartOpen(false)
    addButton.current?.focus({ preventScroll: true })
  }
  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  const { subtotalPaise, ready } = bagSummary(cart, inventory)
  const filtered = products.filter(p => `${p.name} ${p.tag}`.toLowerCase().includes(search.trim().toLowerCase()))

  useEffect(() => {
    const titles: Record<Screen, string> = {
      home: 'The Richness of Our Soil', products: 'Our oils', detail: product.name,
      cart: 'Shopping bag', checkout: 'Demo checkout', success: 'Demo order saved',
      orders: 'My demo orders', admin: 'Demo administration',
    }
    document.title = screen === 'home' ? 'MANA NELA SIRI | ' + titles.home : titles[screen] + ' | MANA NELA SIRI'
  }, [screen, product.name])

  useEffect(() => {
    const restore = (event: PopStateEvent) => {
      const next = restoreScreen(event.state?.screen, ready, lastOrder !== null && event.state?.orderId === lastOrder.id)
      if (next === 'detail') {
        setActive(products.find(p => p.id === event.state.productId)?.id ?? products[0].id)
        setSelection(typeof event.state.selection === 'string' ? event.state.selection : '')
      }
      setMiniCartOpen(false)
      setScreen(next)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [ready, lastOrder])

  const go = (next: Screen, productId = active) => {
    if (next !== screen || location.hash) {
      const entry = next === 'detail' ? { screen: next, productId } : { screen: next }
      history.pushState(entry, '', location.pathname + location.search)
    }
    setMiniCartOpen(false)
    setScreen(next)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' })
  }
  const updateLine = (item: CartItem, quantity: number) => {
    const next = changeQuantity(cart, { ...item, quantity }, inventory)
    if (!next) {
      setNotice('This pack is unavailable or at its demo stock limit.')
      window.setTimeout(() => setNotice(''), 2500)
      return false
    }
    return save({ cart: next })
  }
  const add = (source: HTMLElement, keyboard: boolean) => {
    const p = product
    const quantity = (cart.find(line => line.variantId === selected.id)?.quantity ?? 0) + 1
    const item = { productId: p.id, variantId: selected.id, quantity }
    if (!updateLine(item, quantity)) return

    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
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
    setLastAdded(item)
    setMiniCartOpen(true)
    if (keyboard) requestAnimationFrame(() => shell.current?.querySelector<HTMLButtonElement>('.mns-mini-cart button')?.focus())

    setNotice('')
  }

  const placeOrder = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()

    const errors = deliveryErrors(customer)
    const invalid = Object.keys(errors)[0]
    if (invalid) {
      setAttempted(true)
      e.currentTarget.querySelector<HTMLElement>('[name="' + invalid + '"]')?.focus()
      return
    }

    if (!ready) {
      go('cart')
      return
    }

    const order: Order = {
      id: `MNS-${Date.now().toString().slice(-8)}`,
      date: new Date().toLocaleString('en-IN'),
      customer: customer.name.trim(),
      phone: customer.phone,
      address: `${customer.address.trim()}, ${customer.city.trim()}, ${customer.pincode}`,
      items: cart.map(item => ({
        ...item, pack: resolveVariant(item)!.packLabel,
        unitPricePaise: inventory[item.variantId].pricePaise,
      })),
      totalPaise: subtotalPaise,
      status: 'Placed',
      payment: 'Simulation only',
    }

    const remaining = { ...inventory }
    for (const { variantId, quantity } of cart) {
      const entry = inventory[variantId]
      remaining[variantId] = { ...entry, stock: entry.stock - quantity }
    }
    if (!save({ inventory: remaining, orders: [order, ...orders], cart: [] })) return
    setAttempted(false)
    setCustomer(emptyDelivery)
    setLastOrder(order)
    // Replace the submitted form so Back cannot resubmit it.
    history.replaceState({ screen: 'success', orderId: order.id }, '')
    setMiniCartOpen(false)
    setScreen('success')
    window.scrollTo({ top: 0 })
  }
  const updateStatus = (id: string, status: string) =>
    save({ orders: orders.map(o => o.id === id ? { ...o, status } : o) })
  const saveProduct = (id: string) => {
    const pricePaise = rupeesToPaise(Number(editPrice))
    const stock = Number(editStock)
    if (!/^\d+(?:\.\d{1,2})?$/.test(editPrice) || !editStock.trim() || !validSetting(pricePaise, stock)) {
      setNotice('Enter a positive INR price with up to two decimals and stock from 0 to 100.')
      window.setTimeout(() => setNotice(''), 3500)
      return
    }
    if (save({ inventory: { ...inventory, [id]: { pricePaise, stock } } })) setEditing(null)
  }

  const openProduct = (id: string) => {
    setActive(id)
    setSelection('')
    go('detail', id)
  }
  const productIndex = products.indexOf(product)
  const changeProduct = (step: number) => {
    const next = products[(productIndex + step + products.length) % products.length]
    history.replaceState({ screen, productId: next.id }, '')
    setActive(next.id)
    setSelection('')
  }
  const selectPack = (id: string) => {
    history.replaceState({ screen, productId: active, selection: id }, '')
    setSelection(id)
  }
  const shop = () => {
    setSearch('')
    go('products')
  }
  const admin = screen === 'admin'
  const header = (
    <header className="topbar">
      <button className="brand" onClick={() => go('home')}>
        <img className="brand-logo" src={assetUrl("/optimized/logo.webp")} alt="Mana Nela Siri" loading="eager" decoding="async" fetchPriority="high" />
        <span className="brand-copy"><strong>MANA NELA SIRI</strong><small>మన నేల సిరి · THE RICHNESS OF OUR SOIL</small></span>
      </button>
      <nav className="desktop-nav" aria-label="Main">
        <button aria-current={screen === 'home' ? 'page' : undefined} onClick={() => go('home')}>Home</button>
        <button aria-current={screen === 'products' || screen === 'detail' ? 'page' : undefined} onClick={shop}>Shop oils</button>
        <button aria-current={screen === 'orders' ? 'page' : undefined} onClick={() => go('orders')}>My orders</button>
      </nav>
      <div className="header-actions">
        <button className={`icon-action ${cartPulse ? 'cart-arrival' : ''}`} aria-label="Shopping cart" onClick={() => go('cart')}><ShoppingBag size={19}/><span>{cartCount}</span></button>
        <button className="icon-action" onClick={() => go('admin')} aria-label="Admin"><LayoutDashboard size={19}/></button>
      </div>
    </header>
  )

  const footer = !admin ? (
    <footer className="bottom-bar">
      <span>&copy; MANA NELA SIRI</span>
      <button onClick={shop}>Shop oils</button>
      <button onClick={() => go('orders')}>My orders</button>
      <button onClick={() => go('admin')}>Admin</button>
      <SocialLinks />
    </footer>
  ) : <footer className="bottom-bar"><span>© MANA NELA SIRI</span><span>THE RICHNESS OF OUR SOIL</span><button onClick={() => go('products')}>EXPLORE COLLECTION <ArrowRight size={14}/></button></footer>

  return (
    <div className={admin ? "admin-theme" : "store-theme"}>
    <main className="app-shell" ref={shell} onKeyDown={event => {
      if (miniCartOpen && event.key === 'Escape') closeMiniCart()
    }}>
      {header}
      {(store.blocked || saveFailed) && <p className="mns-demo-note" role="alert">{store.blocked
        ? 'Saved demo data is inaccessible or damaged. Changes blocked to preserve it.'
        : 'Changes not saved. Check browser storage and reload before retrying.'}</p>}
      {warnings.length > 0 && <aside className="mns-demo-note" role="status">
        <strong>Review your bag. Original browser data retained.</strong>
        {warnings.map((warning, index) => <p key={index}>{warning}</p>)}
        <button className="text-button" onClick={() => save({ warnings: [] })}>Dismiss</button>
      </aside>}
      {notice && <div className="mns-toast" role="status">{notice}</div>}

      {miniCartOpen && lastAddedProduct && lastVariant && !!lastAddedQuantity && (
        <aside className="mns-mini-cart" role="status" aria-live="polite">
          <div className="mns-mini-cart-heading">
            <span><CheckCircle2 size={17} /> ADDED TO YOUR BAG</span>
            <button
              type="button"
              aria-label="Close mini cart"
              onClick={closeMiniCart}
            >×</button>
          </div>
          <div className="mns-mini-cart-product">
            <img src={lastAddedProduct.image} alt={lastAddedProduct.name} />
            <div>
              <strong>{lastAddedProduct.name}</strong>
              <span>{lastVariant.packLabel} · Quantity {lastAddedQuantity}</span>
              <small>{formatINR(inventory[lastVariant.id].pricePaise)} demo price</small>
            </div>
          </div>
          <div className="mns-mini-cart-footer">
            <span>Demo subtotal ({cartCount})</span>
            <strong>{formatINR(subtotalPaise)}</strong>
          </div>
          <p>{shippingNote}</p>
          <div className="mns-mini-cart-actions">
            <button type="button" onClick={() => go('cart')}>
              VIEW BAG
            </button>
            <button type="button" disabled={!ready} onClick={() => go('checkout')}>
              CHECKOUT <ArrowRight size={14} />
            </button>
          </div>
        </aside>
      )}

      {screen === 'home' && <Home shop={shop} items={products} inventory={inventory} onOpen={openProduct}/>}

      {screen === 'products' && <section className="collection-screen">
        <div className="showroom-heading">
          <div className="eyebrow"><span/> Mana Nela Siri</div>
          <h1>Our oils</h1>
          <p>Demo prices shown for 1L. Select an oil to see all pack sizes.</p>
        </div>
        <label className="mns-search"><Search size={18}/><input aria-label="Search oils" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search oils..."/></label>
        <ProductGrid items={filtered} inventory={inventory} onOpen={openProduct}/>
        {!filtered.length && <div className="mns-empty" role="status">
          <h2>No matching oils</h2><button className="text-button" onClick={() => setSearch('')}>Clear search</button>
        </div>}
      </section>}

      {screen === 'detail' && product && <section className="product-detail-screen">
        <button className="back-to-collection" onClick={() => go('products')}><ArrowLeft size={16}/> BACK TO COLLECTION</button>
        <div className="detail-layout"><div className="detail-image-panel">
          <div className="gallery-image-stage" key={`${product.id}-${galleryIndex}`}>
            <ProductImage
              src={galleryIndex === 0 ? product.image : assetUrl(`/nutrients/${product.legacyId}-nutrients.svg`)}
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
          <span className="eyebrow"><span/> Oil collection</span><h1>{product.name}</h1><p>{product.subtitle}</p><div className="product-rule"/>
          <div className="detail-fact">
            <label>Pack size <select value={selected.id} onChange={e => selectPack(e.target.value)}>
              {product.variants.map(v => <option key={v.id} value={v.id}>{v.packLabel}</option>)}
            </select></label>
            <strong aria-live="polite">{formatINR(inventory[selected.id].pricePaise)} <small>(demo price)</small></strong>
          </div>
          <p className="detail-note">Demo stock only. Actual availability unconfirmed.</p>
          <div className="mns-buy-row">
            <button ref={addButton} className="primary-button" disabled={store.blocked || unavailable} onClick={e => add(e.currentTarget, e.detail === 0)}>
              {unavailable ? 'Unavailable' : 'Add ' + selected.packLabel} <ShoppingBag size={16}/>
            </button>
          </div>
          <div className="product-controls">
            <button aria-label="Previous product" onClick={() => changeProduct(-1)}><ArrowLeft size={18}/></button>
            <span>{productIndex + 1} &mdash; {String(products.length).padStart(2, '0')}</span>
            <button aria-label="Next product" onClick={() => changeProduct(1)}><ArrowRight size={18}/></button>
          </div>
        </div></div>
      </section>}

      {screen === 'cart' && <section className="mns-page"><button className="back-to-collection" onClick={() => go('products')}><ArrowLeft size={16}/> CONTINUE SHOPPING</button><h1>Your <em>shopping bag.</em></h1>
        {!cart.length ? <div className="mns-empty"><ShoppingCart size={40}/><h2>Your bag is empty</h2><button className="primary-button" onClick={() => go('products')}>Explore oils</button></div> : <>
          <div className="mns-cart-list">{cart.map(item => {
            const p = productById(item.productId)!
            const variant = resolveVariant(item)!
            const { pricePaise, stock } = inventory[item.variantId]
            return <div className="mns-cart-item" role="group" aria-label={p.name + " " + variant.packLabel} key={item.variantId}>
              <img src={p.image} alt={p.name} loading="lazy" decoding="async"/>
              <div><strong>{p.name}</strong><span>{variant.packLabel} &middot; {formatINR(pricePaise)} demo</span>
                {!canSupply(item, inventory) && <span role="alert">Unavailable quantity. Reduce or remove this pack.</span>}
                <div className="mns-qty">
                  <button aria-label="Decrease quantity" onClick={() => updateLine(item, item.quantity - 1)}><Minus size={14}/></button>
                  <b>{item.quantity}</b>
                  <button aria-label="Increase quantity" disabled={item.quantity >= stock || variant.available === false} onClick={() => updateLine(item, item.quantity + 1)}><Plus size={14}/></button>
                </div>
              </div>
              <strong>{formatINR(pricePaise * item.quantity)}</strong>
              <button aria-label="Remove item" onClick={() => updateLine(item, 0)}><Trash2 size={17}/></button>
            </div>
          })}</div>
          <div className="mns-summary"><span>Demo subtotal</span><strong>{formatINR(subtotalPaise)}</strong><p>{shippingNote}</p><button disabled={!ready} className="primary-button" onClick={() => go('checkout')}>Proceed to checkout <ArrowRight size={16}/></button></div>
        </>}
      </section>}

      {screen === 'checkout' && <section className="mns-page"><button className="back-to-collection" onClick={() => go('cart')}><ArrowLeft size={16}/> BACK TO BAG</button><h1>Delivery <em>details.</em></h1><form className="mns-form" noValidate autoComplete="off" onSubmit={placeOrder}>
        <DeliveryFields details={customer} onChange={setCustomer} attempted={attempted}/>
        <div className="mns-summary"><span>Demo subtotal</span><strong>{formatINR(subtotalPaise)}</strong><p>{shippingNote} No real payment will be collected.</p><button className="primary-button" type="submit">Place demo order <ArrowRight size={16}/></button></div>
      </form></section>}

      {screen === 'success' && lastOrder && <section className="mns-page mns-success"><CheckCircle2 size={54}/><p className="eyebrow">DEMO ORDER SAVED</p><h1>Thank you, <em>{lastOrder.customer.trim().split(/\s+/)[0]}.</em></h1><p>No payment was collected. Nothing will be shipped.</p><div className="mns-order-ticket"><span>ORDER NUMBER</span><strong>{lastOrder.id}</strong><span>DEMO SUBTOTAL</span><strong>{formatINR(lastOrder.totalPaise)}</strong><span>PAYMENT</span><strong>{lastOrder.payment}</strong></div><button className="primary-button" onClick={() => go('orders')}>View my orders <ArrowRight size={16}/></button><button className="text-button" onClick={() => go('products')}>Continue shopping</button></section>}

      {screen === 'orders' && <section className="mns-page">
        <h1>My <em>orders.</em></h1>
        <p>Demo orders saved in this browser. No payments collected.</p>
        {orders.length ? orders.map(o => <article className="mns-order-card" key={o.id}>
          <div>
            <strong>{o.id}</strong><span>{o.date}</span>
            {o.items.map((item, index) => <span key={index}>
              {productById(item.productId)?.name ?? 'Previous product'} &middot; {item.pack} &times; {item.quantity}
            </span>)}
          </div>
          <div><span>Demo subtotal</span><strong>{formatINR(o.totalPaise)}</strong><span>Demo status: {o.status}</span></div>
        </article>) : <div className="mns-empty"><Package size={38}/><h2>No orders yet</h2><button className="primary-button" onClick={() => go('products')}>Start shopping</button></div>}
      </section>}

      {screen === 'admin' && <section className="mns-page mns-admin">
        {!adminLogged ? <div className="mns-login"><LayoutDashboard size={36}/><h1>Store <em>administration.</em></h1><p>Demonstration access only. Default password: <b>admin123</b></p><form onSubmit={e => {e.preventDefault();if(adminPassword==='admin123')setAdminLogged(true);else setNotice('Incorrect demo password')}}><label>Demo password<input type="password" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} required/></label><button className="primary-button">Enter dashboard <ArrowRight size={16}/></button></form></div> : <>
          <div className="mns-admin-head"><div><span className="eyebrow">STORE CONTROL CENTRE</span><h1>Admin <em>dashboard.</em></h1></div><button className="text-button" onClick={() => {setAdminLogged(false);setAdminPassword('')}}><LogOut size={16}/> Sign out</button></div>
          <div className="mns-stats"><div><ShoppingBag/><span>Orders</span><strong>{orders.length}</strong></div><div><Boxes/><span>Products</span><strong>{products.length}</strong></div><div><LayoutDashboard/><span>Demo sales</span><strong>{formatINR(orders.reduce((s,o)=>s+o.totalPaise,0))}</strong></div></div>
          <h2>Product & inventory</h2><p>Synthetic demo stock per pack. Prices in INR.</p>
          <div className="mns-admin-products">{products.flatMap(p => p.variants.map(v => {
            const { pricePaise, stock } = inventory[v.id]
            return <div className="mns-admin-product" key={v.id}>
              <img src={p.image} alt={p.name} loading="lazy" decoding="async"/>
              <div><strong>{p.name}</strong><span>{formatINR(pricePaise)} / {v.packLabel} &middot; Stock {stock}</span></div>
              {editing === v.id ? <div className="mns-edit">
                <input aria-label="Demo price" type="number" min="0.01" step="0.01" value={editPrice} onChange={e => setEditPrice(e.target.value)}/>
                <input aria-label="Stock quantity" type="number" min="0" max="100" value={editStock} onChange={e => setEditStock(e.target.value)}/>
                <button onClick={() => saveProduct(v.id)}>Save</button><button onClick={() => setEditing(null)}>Cancel</button>
              </div> : <button className="text-button" onClick={() => {
                setEditing(v.id)
                setEditPrice(String(pricePaise / 100))
                setEditStock(String(stock))
              }}>Edit price / stock</button>}
            </div>
          }))}</div>
          <h2>Customer orders</h2>{orders.length ? orders.map(o=><article className="mns-order-card" key={o.id}><div><strong>{o.id} · {o.customer}</strong><span>{o.phone} · {o.address}</span><span>{o.items.map(i=>`${productById(i.productId)?.name || i.productId} (${i.pack}) × ${i.quantity}`).join(', ')}</span><span>{o.payment}</span></div><div><strong>{formatINR(o.totalPaise)}</strong><select aria-label={`Status for order ${o.id}`} value={o.status} onChange={e=>updateStatus(o.id,e.target.value)}><option>Placed</option><option>Confirmed</option><option>Packing</option><option>Dispatched</option><option>Delivered</option><option>Cancelled</option></select></div></article>) : <p>No demo orders have been placed yet.</p>}
        </>}
      </section>}

      {footer}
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
      <div className="mns-demo-note">DEMONSTRATION STORE · SAMPLE PRICES &amp; SYNTHETIC STOCK · NO REAL PAYMENTS</div>
    </main>
    </div>
  )
}

