import React from 'react'
import ReactDOM from 'react-dom/client'
import OpeningLogo, { shouldShowLogo } from './components/OpeningLogo'
import App from './App'
import { commerceConfig } from './catalogueApi'
import { ApiStore } from './ApiStore'
import SharedCheckout from './SharedCheckout'
import './style.css'
import './storefront.css'

const config = commerceConfig(
  import.meta.env.PROD && import.meta.env.VITE_COMMERCE_MODE !== 'api'
    ? 'invalid'
    : import.meta.env.VITE_COMMERCE_MODE,
  import.meta.env.VITE_API_BASE_URL,
)

const isOwner =
  /^\/admin(?:\/|$)/.test(location.pathname) ||
  location.pathname.startsWith(import.meta.env.BASE_URL + 'admin/') ||
  location.pathname === import.meta.env.BASE_URL + 'admin'
const OwnerAdmin =
  config.mode === 'demo' &&
  import.meta.env.DEV &&
  import.meta.env.VITE_OWNER_MODE === 'mock'
    ? React.lazy(() => import('./admin/OwnerAdmin'))
    : null
// Fragment avoids server logs and referrers. Remove it before loading Razorpay.
const isShared = !isOwner && new URLSearchParams(location.search).has('pay')
const sharedToken = isShared ? location.hash.slice(1) : ''
if (isShared) {
  document.title = 'Secure payment | MANA NELA SIRI'
  const meta = document.createElement('meta')
  meta.name = 'referrer'
  meta.content = 'no-referrer'
  document.head.append(meta)
  history.replaceState(null, '', location.pathname + location.search)
}
if (isOwner) {
  document.title = 'Owner workspace | MANA NELA SIRI'
  const manifest = document.createElement('link')
  manifest.rel = 'manifest'
  manifest.href = import.meta.env.BASE_URL + 'admin.webmanifest'
  document.head.append(manifest)
}

const LiveOwner = React.lazy(() => import('./admin/LiveOwner'))
function OwnerRoute() {
  if (config.mode === 'api')
    return (
      <React.Suspense fallback={<p role="status">Loading workspace...</p>}>
        <LiveOwner origin={config.origin} />
      </React.Suspense>
    )
  if (!OwnerAdmin)
    return (
      <main style={{ padding: '10vh 8vw' }}>
        <h1>Owner access unavailable</h1>
        <p role="alert">
          This workspace is locked until owner authentication is connected.
        </p>
        <a href={import.meta.env.BASE_URL}>Return to storefront</a>
      </main>
    )
  return (
    <React.Suspense fallback={<p role="status">Loading owner preview...</p>}>
      <OwnerAdmin />
    </React.Suspense>
  )
}
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isOwner ? (
      <OwnerRoute />
    ) : isShared ? (
      config.mode === 'api' ? (
        <SharedCheckout origin={config.origin} token={sharedToken} />
      ) : (
        <p role="alert">Payment unavailable.</p>
      )
    ) : (
      <>
        {config.mode === 'demo' ? (
          <App />
        ) : config.mode === 'api' ? (
          <ApiStore origin={config.origin} />
        ) : (
          <p role="alert">Catalogue configuration unavailable.</p>
        )}
        {shouldShowLogo() && <OpeningLogo />}
      </>
    )}
  </React.StrictMode>,
)
