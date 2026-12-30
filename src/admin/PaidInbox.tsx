import { PushControl } from './PushControl'
import { useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { formatINR } from '../currency'
import { Fields } from './BusinessRecords'
import type { OwnerApi } from './ownerApi'
import { record } from './validation'

const endpoint = 'notifications/inbox'
const linkedOrder = () => /^#paid=(MNS-[\w-]{1,124})$/.exec(location.hash)?.[1]
type Entry = {
  id: string
  orderNumber: string
  paidAt: string
  totalPaise: number
  read: boolean
}
type Inbox = {
  items: Entry[]
  latest: string | null
  unread: number
  more: boolean
}

function decode(data: Record<string, unknown>): Inbox {
  if (
    !Number.isSafeInteger(data.unread) ||
    Number(data.unread) < 0 ||
    !(data.latest === null || typeof data.latest === 'string') ||
    typeof data.more !== 'boolean' ||
    !Array.isArray(data.items) ||
    !data.items.every(
      item =>
        record(item) &&
        typeof item.id === 'string' &&
        typeof item.orderNumber === 'string' &&
        /^[\w-]{1,128}$/.test(item.orderNumber) &&
        typeof item.read === 'boolean' &&
        Number.isSafeInteger(item.totalPaise) &&
        typeof item.paidAt === 'string' &&
        Number.isFinite(Date.parse(item.paidAt)),
    )
  )
    throw Error()
  return data as Inbox
}

async function chime(audio: HTMLAudioElement) {
  audio.currentTime = 0
  await audio.play()
}

function Details({ api, number }: { api: OwnerApi; number: string }) {
  const [details, setDetails] = useState<unknown>('Loading order…')
  useEffect(() => {
    const c = new AbortController()
    void api
      .send('orders/' + number, undefined, c.signal)
      .then(({ data }) => {
        if (!record(data) || !Array.isArray(data.items)) throw Error()
        setDetails({
          customer: data.customer,
          phone: data.phone,
          address: data.address,
          pin: data.pin,
          items: data.items.map(item => ({
            product: item.productName,
            pack: item.variantLabel,
            quantity: item.quantity,
            lineTotalPaise: item.lineTotalPaise,
          })),
          subtotalPaise: data.subtotalPaise,
          shippingFeePaise: data.shippingFeePaise,
          taxPaise: data.taxPaise,
          totalPaise: data.totalPaise,
        })
      })
      .catch(() => {
        if (!c.signal.aborted) setDetails('Unable to load order details.')
      })
    return () => c.abort()
  }, [api, number])
  return <Fields value={details} />
}

export function PaidInbox({ api, origin }: { api: OwnerApi; origin: string }) {
  const [linked, setLinked] = useState(linkedOrder)
  const [open, setOpen] = useState(!!linked)
  useEffect(() => {
    function openLinkedOrder() {
      const number = linkedOrder()
      if (!number) return
      history.replaceState(null, '', location.pathname + location.search)
      setLinked(number)
      setOpen(true)
    }
    openLinkedOrder()
    window.addEventListener('hashchange', openLinkedOrder)
    return () => window.removeEventListener('hashchange', openLinkedOrder)
  }, [])
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Inbox>()
  const [detail, setDetail] = useState('')
  const [live, setLive] = useState(false)
  const [failed, setFailed] = useState(false)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [volume, setVolume] = useState(0.8)
  const audio = useRef<HTMLAudioElement | null>(null)
  const latest = useRef<string | null | undefined>(undefined)
  const refresh = useRef(() => {})
  useEffect(() => {
    const player = new Audio(
      import.meta.env.BASE_URL + 'sounds/mns-order-chime.wav',
    )
    player.volume = 0.8
    audio.current = player
    return () => {
      player.pause()
      audio.current = null
    }
  }, [])
  useEffect(() => {
    let pending: AbortController | undefined
    const load = async () => {
      pending?.abort()
      const c = new AbortController()
      pending = c
      try {
        const result = decode(
          await api.send(endpoint + '?page=' + page, undefined, c.signal),
        )
        if (c.signal.aborted) return
        if (
          latest.current !== undefined &&
          result.latest &&
          latest.current !== result.latest &&
          audio.current
        )
          void chime(audio.current).catch(() => {
            setMessage('Sound playback blocked. Test sound again.')
          })
        latest.current = result.latest
        setData(result)
        setFailed(false)
      } catch {
        if (!c.signal.aborted) setFailed(true)
      }
    }
    refresh.current = () => void load()
    void load()
    let connected = false
    let stream: EventSource | undefined
    if (typeof EventSource !== 'undefined') {
      stream = new EventSource(origin + '/api/admin/' + endpoint + '/stream', {
        withCredentials: true,
      })
      stream.addEventListener('ready', () => {
        connected = true
        setLive(true)
        void load()
      })
      stream.addEventListener('paid', () => void load())
      stream.addEventListener('read', () => void load())
      stream.onerror = () => {
        connected = false
        setLive(false)
      }
    }
    // Reconcile even with a healthy stream for commits in a separate worker.
    let ticks = 0
    const timer = setInterval(() => {
      if (!connected || ++ticks % 3 === 0) void load()
    }, 10000)
    return () => {
      clearInterval(timer)
      stream?.close()
      pending?.abort()
      refresh.current = () => {}
    }
  }, [api, origin, page])

  async function toggle(item: Entry) {
    setSaving(true)
    setMessage('')
    try {
      await api.send(endpoint, { id: item.id, read: !item.read })
      refresh.current()
    } catch {
      setMessage('Read status could not be confirmed. Refresh and retry.')
    } finally {
      setSaving(false)
    }
  }
  function move(next: number) {
    setDetail('')
    setData(undefined)
    setPage(next)
  }
  return (
    <section className="paid-inbox" aria-label="Paid order notifications">
      <button
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          setDetail('')
          if (open && page !== 1) move(1)
        }}
      >
        <Bell size={18} aria-hidden="true" /> Notifications{' '}
        <strong aria-live="polite">
          {data ? data.unread + ' unread' : '…'}
        </strong>
      </button>
      {failed && (
        <p role="alert">
          Notifications may be out of date.{' '}
          <button onClick={() => refresh.current()}>Retry</button>
        </p>
      )}
      {open && (
        <div>
          <h2>Paid orders</h2>
          <small>{live ? 'Live updates' : 'Checking every 10 seconds'}</small>
          <PushControl api={api} />
          {linked && (
            <article>
              <h3>{linked}</h3>
              <Details key={linked} api={api} number={linked} />
              <button onClick={() => setLinked(undefined)}>Close order</button>
            </article>
          )}
          <label>
            Notification volume: {Math.round(volume * 100)}%
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={event => {
                const next = Number(event.target.value)
                setVolume(next)
                if (audio.current) audio.current.volume = next
              }}
            />
          </label>
          <button
            onClick={() => {
              setMessage('')
              if (audio.current)
                void chime(audio.current).catch(() =>
                  setMessage('Unable to play notification sound.'),
                )
            }}
          >
            Test sound
          </button>
          <button onClick={() => refresh.current()}>
            Refresh notifications
          </button>
          {message && <p role="status">{message}</p>}
          {data?.items.length === 0 && <p>No paid orders yet.</p>}
          {data?.items.map(item => (
            <article key={item.id}>
              <h3>
                {!item.read && 'New · '}
                {item.orderNumber} · {formatINR(item.totalPaise)}
              </h3>
              <p>
                Payment verified ·{' '}
                {new Date(item.paidAt).toLocaleString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                })}{' '}
                IST
              </p>
              <button
                aria-expanded={detail === item.id}
                onClick={() => setDetail(detail === item.id ? '' : item.id)}
              >
                Order details
              </button>
              <button disabled={saving} onClick={() => void toggle(item)}>
                Mark as {item.read ? 'unread' : 'read'}
              </button>
              {detail === item.id && (
                <Details api={api} number={item.orderNumber} />
              )}
            </article>
          ))}
          {page > 1 && (
            <button onClick={() => move(page - 1)}>Newer notifications</button>
          )}
          {data?.more && (
            <button onClick={() => move(page + 1)}>Older notifications</button>
          )}
        </div>
      )}
    </section>
  )
}
