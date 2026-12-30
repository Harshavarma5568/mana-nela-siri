import { record } from './validation'
import { useEffect, useState } from 'react'
import type { OwnerApi } from './ownerApi'

const path = 'notifications/push'
const base = import.meta.env.BASE_URL
const supported =
  window.isSecureContext &&
  'Notification' in window &&
  'PushManager' in window &&
  'serviceWorker' in navigator

type Device = { id: string; label: string; current: boolean; createdAt: string }
function isDevice(value: unknown): value is Device {
  return (
    record(value) &&
    typeof value.id === 'string' &&
    typeof value.label === 'string' &&
    typeof value.current === 'boolean' &&
    typeof value.createdAt === 'string'
  )
}

export function PushControl({ api }: { api: OwnerApi }) {
  const [key, setKey] = useState('')
  const [devices, setDevices] = useState<Device[]>([])
  const [label, setLabel] = useState('')
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void api
      .send(path, undefined, controller.signal)
      .then(result => {
        if (!Array.isArray(result.devices) || !result.devices.every(isDevice))
          throw Error()
        setDevices(result.devices)
        if (typeof result.publicKey === 'string') setKey(result.publicKey)
        else setMessage('Background alerts are unavailable.')
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setMessage('Unable to check background alerts.')
      })
    return () => controller.abort()
  }, [api, revision])
  const denied = supported && Notification.permission === 'denied'
  async function change(revoke?: string) {
    setBusy(true)
    setMessage('')
    try {
      if (revoke) {
        await api.send(path, { revoke })
        setDevices(list => list.filter(device => device.id !== revoke))
        refresh(value => value + 1)
        return
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        setMessage('Notification permission was not granted.')
        return
      }
      const registration = await navigator.serviceWorker.register(
        base + 'admin-push.js',
        { scope: base + 'admin' },
      )
      if (!registration.active) {
        const worker = registration.installing ?? registration.waiting
        if (!worker) throw Error()
        await new Promise<void>((resolve, reject) => {
          worker.onstatechange = () => {
            if (worker.state === 'activated') resolve()
            if (worker.state === 'redundant') reject()
          }
        })
      }
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      })
      const { endpoint, keys } = subscription.toJSON()
      await api.send(path, { endpoint, ...keys, label: label.trim() })
      setLabel('')
      refresh(value => value + 1)
    } catch {
      setMessage(
        'Unable to update background alerts. Check site permissions and try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <h3>Authorized devices</h3>
      <p>
        Alerts continue after your session expires. Signing out revokes this
        browser.
      </p>
      {devices.map(device => (
        <div key={device.id}>
          <strong>{device.label}</strong>
          {device.current ? ' (this browser)' : ''} &middot;{' '}
          {new Date(device.createdAt).toLocaleString('en-IN')}
          <button
            disabled={busy}
            onClick={() => void change(device.id)}
            aria-label={'Revoke ' + device.label}
          >
            Revoke
          </button>
        </div>
      ))}
      {!supported && (
        <p>
          Background alerts need HTTPS and a supported browser. On iPhone or
          iPad, open from the Home Screen.
        </p>
      )}
      {supported &&
        key &&
        !devices.some(device => device.current) &&
        !denied && (
          <>
            <label>
              Device name{' '}
              <input
                value={label}
                maxLength={48}
                placeholder="Office phone"
                onChange={event => setLabel(event.target.value)}
              />
            </label>
            <button
              disabled={busy || !label.trim()}
              onClick={() => void change()}
            >
              Enable background alerts on this device
            </button>
          </>
        )}
      {denied && (
        <p>Allow notifications in browser settings to receive alerts.</p>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  )
}
