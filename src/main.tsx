import React from 'react'
import ReactDOM from 'react-dom/client'
import CinematicIntro, { shouldPlayIntro } from './components/CinematicIntro'
import App from './App'
import { commerceConfig } from './catalogueApi'
import { ApiStore } from './ApiStore'
import './style.css'
import './storefront.css'

const config = commerceConfig(
  import.meta.env.VITE_COMMERCE_MODE,
  import.meta.env.VITE_API_BASE_URL,
)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {config.mode === 'demo' ? (
      <App />
    ) : config.mode === 'api' ? (
      <ApiStore origin={config.origin} />
    ) : (
      <p role="alert">Catalogue configuration unavailable.</p>
    )}
    {shouldPlayIntro() && <CinematicIntro />}
  </React.StrictMode>,
)
