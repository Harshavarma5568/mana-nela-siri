import { useLayoutEffect, useRef, useState } from 'react'

const displayMs = 800
const revealMs = 500
const loadTimeoutMs = 2000
const sessionKey = 'mns-intro-seen'

export function shouldShowLogo() {
  try {
    if (sessionStorage.getItem(sessionKey)) return false
    // Internal links reload the document, including returns from a deep link.
    sessionStorage.setItem(sessionKey, '1')
    const params = new URLSearchParams(location.search)
    return (
      !location.hash &&
      !['shop', 'product', 'bag', 'orders'].some((key) => params.has(key))
    )
  } catch {
    return false
  }
}

export default function OpeningLogo() {
  const dialog = useRef<HTMLDialogElement>(null)
  const logo = useRef<HTMLImageElement>(null)
  const [loaded, setLoaded] = useState(false)
  const [done, setDone] = useState(false)

  useLayoutEffect(() => {
    const panel = dialog.current
    if (!panel) return
    panel.showModal()
    return () => panel.close()
  }, [done])

  useLayoutEffect(() => {
    const panel = dialog.current
    const image = logo.current
    if (done || !panel || !image) return

    let fade: Animation | undefined
    let zoom: Animation | undefined
    const reveal = () => {
      if (
        !loaded ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        !panel.animate
      ) {
        setDone(true)
        return
      }

      // Fade the entire dialog so the logo and cream background fade together.
      const timing = {
        duration: revealMs,
        easing: 'ease-in-out',
        fill: 'forwards',
      } as const
      fade = panel.animate({ opacity: [1, 0] }, timing)
      zoom = image.animate({ transform: ['scale(1)', 'scale(1.08)'] }, timing)
      fade.onfinish = () => setDone(true)
    }
    const timer = window.setTimeout(reveal, loaded ? displayMs : loadTimeoutMs)
    return () => {
      window.clearTimeout(timer)
      fade?.cancel()
      zoom?.cancel()
    }
  }, [loaded, done])

  if (done) return null
  return (
    <dialog
      ref={dialog}
      className="store-theme opening-logo"
      onCancel={() => setDone(true)}
    >
      <img
        ref={logo}
        src={import.meta.env.BASE_URL + 'optimized/logo.webp'}
        alt="Mana Nela Siri"
        onLoad={() => setLoaded(true)}
        onError={() => setDone(true)}
      />
    </dialog>
  )
}
