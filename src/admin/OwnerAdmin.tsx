import { useEffect, useRef, useState } from 'react'
import {
  LayoutDashboard,
  Package,
  Shapes,
  Boxes,
  ShoppingCart,
  Truck,
  Wallet,
  Bell,
  ChartColumn,
  Settings,
  LogOut,
  Menu,
  X,
  ChevronRight,
} from 'lucide-react'
import { decodeSession, type OwnerSession } from './session'
import { previewAdapter, scenarios, type Scenario } from './fixtures'
import { LedgerView } from './LedgerView'
import { previewLedger } from './reconciliationMock'
import Dashboard from './Dashboard'
import { OperationsView } from './Operations'
import { previewOperations } from './operationsMock'
import { CatalogueManager } from './CatalogueManager'
import { previewCatalogue } from './managementMock'
import { Notice } from './components'
import { Reports } from './Reports.tsx'
import { SettingsView } from './Settings.tsx'
import { previewSettings } from './settingsMock'
import './owner.css'

type Dirty = { current: boolean }
function canLeave(dirty: Dirty) {
  return !dirty.current || window.confirm('Discard unsaved settings changes?')
}

const sections = [
  ['Dashboard', LayoutDashboard],
  ['Products', Package],
  ['Categories', Shapes],
  ['Inventory', Boxes],
  ['Orders', ShoppingCart],
  ['Shipping', Truck],
  ['Payments', Wallet],
  ['Notifications', Bell],
  ['Reports', ChartColumn],
  ['Settings', Settings],
] as const
type Section = (typeof sections)[number][0]

function Workspace({
  empty,
  logout,
  dirty,
}: {
  dirty: Dirty
  empty: boolean
  logout: () => void
}) {
  const [settings] = useState(previewSettings)
  const [operations] = useState(() => previewOperations(empty))
  const [ledger] = useState(() => previewLedger(operations.snapshots()))
  const [catalogue] = useState(() => previewCatalogue(empty))
  const [inventoryProduct, setInventoryProduct] = useState('')
  const [current, setCurrent] = useState<Section>('Dashboard')
  const [open, setOpen] = useState(false)
  const content = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  function navigate(label: Section, productId = '') {
    if (label !== current && !canLeave(dirty)) return
    setInventoryProduct(productId)
    setCurrent(label)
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
            Mana Nela Siri<small>Owner workspace</small>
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
          <button
            className="oa-exit"
            onClick={() => {
              if (canLeave(dirty)) logout()
            }}
          >
            <LogOut size={18} aria-hidden="true" />
            End preview
          </button>
        </nav>
      </aside>
      <main ref={content} tabIndex={-1} id="owner-content">
        <div className="oa-crumb">
          Owner <ChevronRight size={14} aria-hidden="true" />
          {current}
        </div>
        {current === 'Payments' || current === 'Notifications' ? (
          <LedgerView
            key={current}
            client={ledger}
            notifications={current === 'Notifications'}
          />
        ) : current === 'Orders' || current === 'Shipping' ? (
          <OperationsView key={current} section={current} client={operations} />
        ) : current === 'Products' ||
          current === 'Categories' ||
          current === 'Inventory' ? (
          <CatalogueManager
            key={current + inventoryProduct}
            inventoryProduct={inventoryProduct}
            manageVariants={id => navigate('Inventory', id)}
            section={current}
            client={catalogue}
          />
        ) : current === 'Reports' ? (
          <Reports
            operations={operations}
            ledger={ledger}
            catalogue={catalogue}
            lowOnly={settings.read().stock === 'Low and out of stock'}
          />
        ) : current === 'Settings' ? (
          <SettingsView client={settings} dirty={dirty} />
        ) : empty ? (
          <>
            <h1>Dashboard</h1>
            <Notice
              title="No activity yet"
              description="No sample orders or inventory alerts for this period."
            />
          </>
        ) : (
          <Dashboard
            ledger={ledger.summary()}
            navigate={navigate}
            summary={operations.summary()}
            alerts={catalogue.alerts()}
          />
        )}
      </main>
    </div>
  )
}

type State = OwnerSession | { state: 'loading' | 'error' }
function SessionGate({
  scenario,
  dirty,
}: {
  dirty: Dirty
  scenario: Scenario
}) {
  const [adapter] = useState(() => previewAdapter(scenario))
  const [session, setSession] = useState<State>({ state: 'loading' })
  const [request, setRequest] = useState<{
    action: 'session' | 'login' | 'logout'
  }>({ action: 'session' })
  function run(action: typeof request.action) {
    setSession({ state: 'loading' })
    setRequest({ action })
  }
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    adapter[request.action](signal)
      .then(value => {
        if (!signal.aborted) setSession(decodeSession(value))
      })
      .catch(() => {
        if (!signal.aborted) setSession({ state: 'error' })
      })
    return () => controller.abort()
  }, [adapter, request])
  useEffect(() => {
    if (session.state !== 'active') return
    const expire = () => {
      if (Date.now() >= session.expiresAt) setSession({ state: 'expired' })
    }
    const timer = setTimeout(
      expire,
      Math.max(0, session.expiresAt - Date.now()),
    )
    document.addEventListener('visibilitychange', expire)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', expire)
    }
  }, [session])
  switch (session.state) {
    case 'loading':
      return (
        <Notice
          title="Checking owner session…"
          description="Loading the development preview."
        />
      )
    case 'error':
      return (
        <Notice
          error
          title="Session check failed"
          description="The dashboard is locked."
          action="Retry"
          onAction={() => run(request.action)}
        />
      )
    case 'unauthorized':
    case 'expired':
      return (
        <Notice
          title={
            session.state === 'expired'
              ? 'Session expired'
              : 'Owner access required'
          }
          description="Only a simulated owner session is available here."
          action="Start owner preview"
          onAction={() => run('login')}
        />
      )
    case 'active':
      return (
        <Workspace
          dirty={dirty}
          empty={scenario === 'Empty'}
          logout={() => run('logout')}
        />
      )
  }
}

export default function OwnerAdmin() {
  const dirty = useRef(false)
  const [scenario, setScenario] = useState<Scenario>('Dashboard')
  return (
    <div className="owner-app">
      <div className="oa-preview">
        <strong>Development preview · Sample data only</strong>
        <label>
          Scenario
          <select
            value={scenario}
            onChange={event => {
              if (canLeave(dirty)) setScenario(event.target.value as Scenario)
            }}
          >
            {scenarios.map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      <SessionGate dirty={dirty} key={scenario} scenario={scenario} />
    </div>
  )
}
