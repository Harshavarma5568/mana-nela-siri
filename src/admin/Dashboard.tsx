import { useState } from 'react'
import {
  CalendarDays,
  IndianRupee,
  ShoppingBag,
  PackageCheck,
  PackageOpen,
} from 'lucide-react'
import { formatINR } from '../currency'
import type { PreviewCatalogue } from './managementMock'
import type { PreviewOperations } from './operationsMock'
type Summary = ReturnType<PreviewOperations['summary']>
import { Metric, Panel } from './components'

function SalesChart({ sales }: Pick<Summary, 'sales'>) {
  const [index, setIndex] = useState(sales.length - 1)
  const active = sales[index]
  const ceiling = 1_000_000
  const points = sales.map(({ paise }, i) => ({
    x: (100 * i) / (sales.length - 1),
    y: 100 * (1 - paise / ceiling),
  }))
  const line = points.map(({ x, y }) => x + ',' + y).join(' ')
  return (
    <Panel title="Sales overview" aside="Captured revenue">
      <div className="oa-chart-value" aria-live="polite">
        {active.day} &middot; {formatINR(active.paise)}{' '}
        <span>{active.orders} orders</span>
      </div>
      <div className="oa-chart">
        {[10, 7.5, 5, 2.5, 0].map((tick, i) => (
          <div aria-hidden="true" key={tick} style={{ top: i * 25 + '%' }}>
            <span>{tick ? tick + 'k' : '0'}</span>
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="sales-fill" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#27836b" stopOpacity=".28" />
              <stop offset="100%" stopColor="#27836b" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <polygon
            fill="url(#sales-fill)"
            points={'0,100 ' + line + ' 100,100'}
          />
          <polyline
            points={line}
            fill="none"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {sales.map((sale, i) => (
          <button
            key={sale.day}
            style={{ left: points[i].x + '%' }}
            aria-label={
              sale.day +
              ', ' +
              formatINR(sale.paise) +
              ', ' +
              sale.orders +
              ' orders'
            }
            aria-pressed={i === index}
            onClick={() => setIndex(i)}
            onFocus={() => setIndex(i)}
          >
            <i style={{ top: points[i].y + '%' }} />
            <span>{sale.day}</span>
          </button>
        ))}
      </div>
    </Panel>
  )
}
function Fulfilment({
  count,
  fulfilment,
}: {
  count: number
  fulfilment: Summary['fulfilment']
}) {
  let sum = 0
  const segments = fulfilment.map(({ count: units, color }) => {
    const from = sum
    sum += units
    return color + ' ' + (from / count) * 100 + '% ' + (sum / count) * 100 + '%'
  })
  return (
    <Panel title="Fulfilment" aside="By stage">
      <div className="oa-stages">
        <div
          className="oa-ring"
          aria-hidden="true"
          style={{ background: 'conic-gradient(' + segments.join(',') + ')' }}
        >
          <div>
            <b>{count}</b>orders
          </div>
        </div>
        <ul>
          {fulfilment.map(stage => (
            <li key={stage.label}>
              <i style={{ background: stage.color }} />
              {stage.label}
              <b>{stage.count}</b>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  )
}

export default function Dashboard({
  ledger,
  navigate,
  alerts,
  summary: { sales, fulfilment, recent },
}: {
  ledger: { exceptions: number; failures: number }
  navigate: (label: 'Payments' | 'Notifications') => void
  summary: Summary
  alerts: ReturnType<PreviewCatalogue['alerts']>
}) {
  const revenue = sales.reduce((sum, s) => sum + s.paise, 0)
  const orders = sales.reduce((sum, s) => sum + s.orders, 0)
  const delivered = fulfilment.find(s => s.label === 'Delivered')!.count
  return (
    <>
      <div className="oa-heading">
        <h1>Dashboard</h1>
        <span>
          <CalendarDays size={16} aria-hidden="true" />
          Sample week &middot; 14–20 Dec 2026
        </span>
      </div>
      <div className="cm ledger-links">
        <button onClick={() => navigate('Payments')}>
          Payment exceptions · {ledger.exceptions}
        </button>
        <button onClick={() => navigate('Notifications')}>
          Notification failures · {ledger.failures}
        </button>
      </div>
      <div className="oa-metrics">
        <Metric
          icon={IndianRupee}
          label="Revenue"
          value={formatINR(revenue)}
          note="Captured payments"
        />
        <Metric
          icon={ShoppingBag}
          label="Orders"
          value={orders}
          note="Paid orders this week"
        />
        <Metric
          icon={PackageCheck}
          label="Delivered"
          value={delivered}
          note={orders - delivered + ' still in progress'}
        />
        <Metric
          icon={PackageOpen}
          label="Low stock"
          value={alerts.length}
          note="At threshold or sold out"
        />
      </div>
      <div className="oa-panels">
        <SalesChart sales={sales} />
        <Fulfilment fulfilment={fulfilment} count={orders} />
        <Panel title="Recent orders" aside="20 Dec · IST">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Time</th>
                <th>Stage</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {recent.map(row => (
                <tr key={row.id}>
                  <th scope="row">{row.id}</th>
                  <td>{row.time}</td>
                  <td>
                    <span>{row.status}</span>
                  </td>
                  <td>{formatINR(row.paise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="Low-stock alerts" aside="Available units">
          <ul className="oa-stock">
            {!alerts.length && <li>No stock alerts.</li>}
            {alerts.map(item => (
              <li key={item.id}>
                {item.image && <img alt="" src={item.image} />}
                <span>
                  {item.oil}
                  <small>{item.pack}</small>
                </span>
                <b>{item.left} left</b>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  )
}
