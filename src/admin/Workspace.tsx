import { useRef, useState, type ReactNode } from 'react'
import {
  Menu,
  X,
  ChevronRight,
  LogOut,
  ExternalLink,
  type LucideIcon,
} from 'lucide-react'
import './owner.css'
export function WorkspaceShell<T extends string>({
  sections,
  current,
  select,
  logout,
  exit,
  websiteLink = false,
  children,
}: {
  sections: readonly (readonly [T, LucideIcon])[]
  current: T
  select: (label: T) => boolean
  logout: () => void
  exit: string
  websiteLink?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const content = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  function navigate(label: T) {
    if (!select(label)) return
    setOpen(false)
    content.current?.focus()
    window.scrollTo(0, 0)
  }
  return (
    <div className="oa-layout">
      <a className="oa-skip" href="#owner-content">
        Skip to workspace
      </a>
      <aside
        onKeyDown={event => {
          if (event.key === 'Escape' && open) {
            setOpen(false)
            toggle.current?.focus()
          }
        }}
      >
        <div className="oa-brand">
          <img src={import.meta.env.BASE_URL + 'optimized/logo.webp'} alt="" />
          <div>
            Mana Nela Siri<small>Owner admin</small>
          </div>
          <button
            ref={toggle}
            aria-label="Toggle navigation"
            aria-expanded={open}
            aria-controls="owner-nav"
            onClick={() => setOpen(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
        <nav
          id="owner-nav"
          aria-label="Owner"
          className={open ? 'oa-open' : ''}
        >
          {sections.map(([label, Icon]) => (
            <button
              key={label}
              aria-current={current === label ? 'page' : undefined}
              onClick={() => navigate(label)}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          ))}
          {websiteLink && (
            <a className="oa-store-link" href={import.meta.env.BASE_URL}>
              <ExternalLink size={18} aria-hidden="true" />
              View website
            </a>
          )}
          <button
            className="oa-exit"
            onClick={() => {
              logout()
            }}
          >
            <LogOut size={18} aria-hidden="true" />
            {exit}
          </button>
        </nav>
      </aside>
      <main ref={content} tabIndex={-1} id="owner-content">
        <div className="oa-crumb">
          Owner <ChevronRight size={14} aria-hidden="true" />
          {current}
        </div>
        {children}
      </main>
    </div>
  )
}
