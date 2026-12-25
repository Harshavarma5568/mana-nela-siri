import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export function Panel({
  title,
  aside,
  children,
}: {
  title: string
  aside?: string
  children: ReactNode
}) {
  return (
    <section className="oa-panel">
      <header>
        <h2>{title}</h2>
        {aside && <span>{aside}</span>}
      </header>
      {children}
    </section>
  )
}
export function Metric({
  icon: Icon,
  label,
  value,
  note,
}: {
  icon: LucideIcon
  label: string
  value: string | number
  note: string
}) {
  return (
    <div className="oa-metric">
      <div>
        <Icon aria-hidden="true" size={18} />
        {label}
      </div>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  )
}
export function Notice({
  title,
  description,
  action,
  onAction,
  error = false,
}: {
  title: string
  description: string
  action?: string
  onAction?: () => void
  error?: boolean
}) {
  return (
    <section className="oa-notice">
      <div role={error ? 'alert' : 'status'}>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {action && <button onClick={onAction}>{action}</button>}
    </section>
  )
}
