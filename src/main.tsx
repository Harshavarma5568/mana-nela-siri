import React from 'react'
import ReactDOM from 'react-dom/client'
import CinematicIntro, { shouldPlayIntro } from './components/CinematicIntro'
import App from './App'
import './style.css'
import './storefront.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    {shouldPlayIntro() && <CinematicIntro />}
  </React.StrictMode>,
)
