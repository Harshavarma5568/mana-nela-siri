import { PaidInbox } from './PaidInbox'
import { Business } from './Business'
import { useState, useEffect, useRef } from 'react'
import {
  ClipboardList,
  CreditCard,
  ChartColumn,
  Settings,
  History,
  LayoutDashboard,
  Package,
  Shapes,
  Boxes,
  Lock,
  TriangleAlert,
} from 'lucide-react'
import { WorkspaceShell } from './Workspace'
import { Metric, Panel } from './components'
import { CatalogueManager } from './CatalogueManager'
import { AccessDenied, ownerApi, type OwnerApi } from './ownerApi'
import type { Snapshot } from './management'

const sections = [
  ['Dashboard', LayoutDashboard],
  ['Orders', ClipboardList],
  ['Products', Package],
  ['Categories', Shapes],
  ['Inventory', Boxes],
  ['Payments', CreditCard],
  ['Reports', ChartColumn],
  ['Settings', Settings],
  ['Audit', History],
  ['Password', Lock],
] as const
type Section = (typeof sections)[number][0]
function Overview({ api }: { api: OwnerApi }) {
  const [data, setData] = useState<Snapshot | null>()
  useEffect(() => {
    const c = new AbortController()
    api
      .request(null, c.signal)
      .then(setData)
      .catch(() => {
        if (!c.signal.aborted) setData(null)
      })
    return () => c.abort()
  }, [api])
  if (!data)
    return data === null ? (
      <p role="alert">Dashboard unavailable. Reload to retry.</p>
    ) : (
      <p role="status">Loading dashboard...</p>
    )
  const { rows } = data.inventory
  return (
    <>
      <h1>Dashboard</h1>
      <div className="oa-metrics oa-live-metrics">
        <Metric
          icon={Package}
          label="Published products"
          value={data.products.filter(p => p.status === 'Published').length}
          note="Visible on the website"
        />
        <Metric
          icon={TriangleAlert}
          label="Low stock"
          value={
            rows.filter(r => r.active && r.available <= r.threshold).length
          }
          note="Active pack sizes needing attention"
        />
      </div>
    </>
  )
}
function Credentials({
  change = false,
  submit,
}: {
  change?: boolean
  submit: (data: FormData) => void
}) {
  return (
    <div className={change ? 'oa-auth' : 'oa-auth oa-login'}>
      <Panel title={change ? 'Change password' : 'Owner login'}>
        {!change && (
          <div className="oa-brand">
            <img src={import.meta.env.BASE_URL + 'optimized/logo.webp'} alt="" />
            <div>
              Mana Nela Siri<small>Owner admin</small>
            </div>
          </div>
        )}
        <form
          onSubmit={event => {
            event.preventDefault()
            submit(new FormData(event.currentTarget))
            event.currentTarget.reset()
          }}
        >
          {!change && (
            <label>
              Owner email
              <input
                required
                name="email"
                type="email"
                autoComplete="username"
                maxLength={254}
              />
            </label>
          )}
          <label>
            Current password
            <input
              required
              name="password"
              type="password"
              autoComplete="current-password"
              maxLength={256}
            />
          </label>
          {change && (
            <label>
              New password (15 or more characters)
              <input
                required
                name="newPassword"
                type="password"
                minLength={15}
                maxLength={256}
                autoComplete="new-password"
              />
            </label>
          )}
          <button type="submit">
            {change ? 'Change password and sign out' : 'Sign in'}
          </button>
        </form>
        {!change && (
          <a className="oa-auth-link" href={import.meta.env.BASE_URL}>
            View website
          </a>
        )}
      </Panel>
    </div>
  )
}
export default function LiveOwner({ origin }: { origin: string }) {
  const [logoutPending, setLogoutPending] = useState(false)
  const [until, setUntil] = useState(0)
  const [busy, setBusy] = useState(true)
  const [notice, setNotice] = useState('')
  const [section, setSection] = useState<Section>('Dashboard')
  const [product, setProduct] = useState('')
  const controller = useRef<AbortController | null>(null)
  const [api] = useState(() =>
    ownerApi(origin, () => {
      setUntil(0)
      setNotice('Please sign in again.')
    }),
  )
  useEffect(() => {
    const c = new AbortController()
    api
      .authenticate(c.signal)
      .then(s => setUntil(s.expiresAt))
      .catch(error => {
        if (!c.signal.aborted)
          setNotice(
            error instanceof AccessDenied
              ? ''
              : 'Session unavailable. Reload to retry.',
          )
      })
      .finally(() => {
        if (!c.signal.aborted) setBusy(false)
      })
    return () => {
      c.abort()
      controller.current?.abort()
    }
  }, [api])
  useEffect(() => {
    if (!until || busy || logoutPending) return
    let pending: AbortController | undefined
    function expire() {
      api.forget()
      setUntil(0)
      setNotice('Session ended. Sign in again.')
    }
    function check() {
      pending?.abort()
      if (Date.now() >= until) return expire()
      if (document.visibilityState !== 'visible') return
      pending = new AbortController()
      // The API locks the workspace on failed verification.
      void api.revalidate(pending.signal).catch(() => {})
    }
    const timer = setTimeout(expire, Math.max(0, until - Date.now()))
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    return () => {
      pending?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
    }
  }, [until, api, busy, logoutPending])
  function select(label: Section, id = '') {
    setProduct(id)
    setSection(label)
    setNotice('')
    return true
  }
  async function act(data?: FormData) {
    if (busy) return
    setBusy(true)
    setNotice('')
    const c = new AbortController()
    controller.current = c
    const field = (key: string) => String(data?.get(key) ?? '')
    try {
      if (!until) {
        const session = await api.authenticate(c.signal, {
          email: field('email').trim(),
          password: field('password'),
        })
        setLogoutPending(false)
        select('Dashboard')
        setUntil(session.expiresAt)
      } else {
        if (!data) setLogoutPending(true)
        await api.end(
          data
            ? {
                currentPassword: field('password'),
                newPassword: field('newPassword'),
              }
            : undefined,
        )
        setUntil(0)
        setNotice(data ? 'Password changed. Sign in again.' : 'Signed out.')
      }
    } catch (error) {
      if (!until)
        setNotice(
          error instanceof AccessDenied
            ? 'Sign-in refused. Check credentials and origin.'
            : 'Sign-in unavailable. Try again later.',
        )
      else if (!(error instanceof AccessDenied))
        setNotice(
          data
            ? 'Password change unconfirmed. Check your credentials before retrying.'
            : 'Sign-out unconfirmed. Retry before leaving this device.',
        )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="owner-app">
      {notice && (
        <p className="oa-auth" role="alert">
          {notice}
        </p>
      )}
      {busy ? (
        <p role="status">Checking owner access...</p>
      ) : !until ? (
        <Credentials submit={act} />
      ) : logoutPending ? (
        <button onClick={() => void act()}>Retry sign out</button>
      ) : (
        <WorkspaceShell
          sections={sections}
          select={select}
          current={section}
          logout={() => void act()}
          exit="Sign out"
          websiteLink
        >
          <PaidInbox api={api} origin={origin} />
          {section === 'Dashboard' ? (
            <>
              <Overview api={api} />
              <Business api={api} section="Orders" />
            </>
          ) : section === 'Password' ? (
            <Credentials change submit={act} />
          ) : section === 'Products' ||
            section === 'Categories' ||
            section === 'Inventory' ? (
            <CatalogueManager
              key={section + product}
              client={api}
              section={section}
              inventoryProduct={product}
              manageVariants={id => select('Inventory', id)}
            />
          ) : (
            <Business key={section} section={section} api={api} />
          )}{' '}
        </WorkspaceShell>
      )}
    </div>
  )
}
