import { useState, useEffect } from 'react'
import { Panel } from './components'
import { stockOptions, validate, type Preferences } from './settings'
import type { previewSettings } from './settingsMock'
import './settings.css'
export function SettingsView({
  client,
  dirty,
}: {
  client: ReturnType<typeof previewSettings>
  dirty: { current: boolean }
}) {
  const [draft, set] = useState(client.read)
  const [message, notify] = useState('')
  const saved = client.read()
  const changed = Object.keys(saved).some(
    key => saved[key as keyof Preferences] !== draft[key as keyof Preferences],
  )
  useEffect(() => {
    dirty.current = changed
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    if (changed) window.addEventListener('beforeunload', warn)
    return () => {
      dirty.current = false
      window.removeEventListener('beforeunload', warn)
    }
  }, [changed, dirty])
  function field(key: keyof Preferences, label: string, multiline = false) {
    const props = {
      value: draft[key],
      maxLength: 2000,
      onChange: (
        e: React.ChangeEvent<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >,
      ) => {
        set({ ...draft, [key]: e.target.value })
        notify('')
      },
    }
    return (
      <label>
        {label}
        {key === 'stock' ? (
          <select {...props}>
            {stockOptions.map(v => (
              <option key={v}>{v}</option>
            ))}
          </select>
        ) : multiline ? (
          <textarea {...props} rows={3} />
        ) : (
          <input {...props} />
        )}
      </label>
    )
  }
  return (
    <>
      <h1>Settings</h1>
      <p>
        Single owner · Preview only. Changes are never published or permanently
        saved. Reloading or ending this session clears them.
      </p>
      <form
        className="os-form"
        onSubmit={e => {
          e.preventDefault()
          const error = validate(draft)
          if (error) return notify(error)
          client.save(draft)
          notify('Applied to this preview session only.')
        }}
      >
        <Panel title="Store profile">
          {field('store', 'Store name (required)')}
          {field('business', 'Registered business name')}
          {field('address', 'Business address', true)}
        </Panel>
        <Panel title="Public contact">
          {field('email', 'Email')}
          {field('phone', 'Phone')}
          {field('instagram', 'Instagram profile')}
          {field('youtube', 'YouTube channel')}
        </Panel>
        <Panel title="Shipping">
          <p>
            India Post counter dispatch from Autonagar, Hyderabad 500070.
            Standard and express quotes require contractual tariffs, packed
            weight and destination PIN. Manage preview tariffs in Shipping.
          </p>
        </Panel>
        <Panel title="Payments">
          <p>
            Guest checkout without OTP. Online only. No COD, EMI, discounts or
            offers. Razorpay live webhook delivery pending. Production payments
            disabled here.
          </p>
        </Panel>
        <Panel title="Paid order notifications">
          <p>
            Preview only. Sign in to the live owner panel for notification
            history.
          </p>
        </Panel>
        <Panel title="Inventory">
          {field('stock', 'Inventory report view')}
          <p>Manage per-variant alert thresholds in Inventory.</p>
        </Panel>
        <Panel title="Store policies">
          <p>
            Statutory consumer rights always apply. Payment exceptions require
            internal reconciliation.
          </p>
          {field('policy', 'Additional policy draft', true)}
        </Panel>
        <Panel title="SEO defaults">
          {field('title', 'Page title (required)')}
          {field('description', 'Meta description', true)}
        </Panel>
        <footer>
          <span role="status">
            {message || (changed ? 'Unsaved changes' : 'Preview only')}
          </span>
          <button
            type="button"
            disabled={!changed}
            onClick={() => {
              set(saved)
              notify('')
            }}
          >
            Discard edits
          </button>
          <button disabled={!changed}>Apply to preview</button>
        </footer>
      </form>
    </>
  )
}
