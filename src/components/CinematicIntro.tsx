import { useLayoutEffect, useRef, useState } from 'react'
import './cinematic-intro.css'

const base = import.meta.env.BASE_URL
const sessionKey = 'mns-intro-seen'
const motionQuery = '(prefers-reduced-motion: reduce)'
const startupLimitMs = 500
const footageMs = 2300
const revealMs = 700

// Claim once at application startup, outside React's Strict Mode render cycle.
export function shouldPlayIntro() {
  try {
    if (sessionStorage.getItem(sessionKey)) return false
    sessionStorage.setItem(sessionKey, '1')
    return !location.hash && !window.matchMedia(motionQuery).matches
  } catch {
    return false
  }
}

export default function CinematicIntro() {
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [phase, setPhase] = useState<'film' | 'logo' | 'done'>('film')
  const finish = () => setPhase('done')
  const done = phase === 'done'

  useLayoutEffect(() => {
    const panel = dialog.current
    const film = video.current
    if (done || !panel || !film) return

    const motion = window.matchMedia(motionQuery)
    let active = true
    let reveal: number | undefined
    let deadline: number | undefined
    const startup = window.setTimeout(finish, startupLimitMs)
    // Never interrupt someone who started shopping while the video buffered.
    const cancelPending = () => {
      if (!panel.open) finish()
    }
    const start = () => {
      window.clearTimeout(startup)
      try {
        panel.showModal()
        reveal = window.setTimeout(() => setPhase('logo'), footageMs)
        deadline = window.setTimeout(finish, footageMs + revealMs)
      } catch {
        finish()
      }
    }

    try {
      window.addEventListener('pointerdown', cancelPending)
      window.addEventListener('keydown', cancelPending)
      window.addEventListener('scroll', cancelPending)
      film.addEventListener('playing', start, { once: true })
      motion.addEventListener('change', finish)
      film.play().catch(() => {
        if (active) finish()
      })
    } catch {
      finish()
    }

    return () => {
      active = false
      window.removeEventListener('pointerdown', cancelPending)
      window.removeEventListener('keydown', cancelPending)
      window.removeEventListener('scroll', cancelPending)
      film.removeEventListener('playing', start)
      window.clearTimeout(startup)
      window.clearTimeout(reveal)
      window.clearTimeout(deadline)
      motion.removeEventListener?.('change', finish)
      film.pause()
      panel.close?.()
    }
  }, [done])

  if (done) return null

  return (
    <dialog
      ref={dialog}
      data-phase={phase}
      className="mns-cinematic-intro"
      aria-label="MANA NELA SIRI brand introduction"
      onCancel={finish}
    >
      <video
        ref={video}
        muted
        autoPlay
        playsInline
        aria-label="Basava turning a wooden chekku oil mill"
        onError={event => {
          // React also forwards source errors while the browser tries MP4.
          if (event.target === event.currentTarget) finish()
        }}
      >
        <source
          src={base + 'brand/cinematic/basava-intro.webm'}
          type="video/webm"
        />
        <source
          src={base + 'brand/cinematic/basava-intro.mp4'}
          type="video/mp4"
          onError={finish}
        />
      </video>
      <img
        className="mns-intro-brand-logo"
        src={base + 'optimized/logo.webp'}
        alt="MANA NELA SIRI"
        hidden={phase !== 'logo'}
        onError={finish}
      />
      <button type="button" onClick={finish}>
        Skip intro
      </button>
    </dialog>
  )
}
