import type { OwnerAdapter } from './session'

export const scenarios = [
  'Dashboard',
  'Empty',
  'Unauthorized',
  'Expired session',
  'Error',
] as const
export type Scenario = (typeof scenarios)[number]
const previewLifetime = 15 * 60 * 1000
export function previewAdapter(scenario: Scenario): OwnerAdapter {
  let expiresAt = Date.now() + previewLifetime
  let signedOut = scenario === 'Unauthorized'
  let expired = scenario === 'Expired session'
  let fail = scenario === 'Error'
  async function read(signal: AbortSignal) {
    await new Promise<void>(resolve => setTimeout(resolve, 350))
    signal.throwIfAborted()
    if (fail) {
      fail = false
      throw Error('Preview unavailable')
    }
    if (signedOut) return { status: 'unauthorized' }
    if (expired) return { status: 'expired' }
    return {
      status: 'active',
      role: 'owner',
      ownerId: 'preview-owner',
      expiresAt,
    }
  }
  return {
    session: read,
    login(signal) {
      signedOut = false
      expired = false
      expiresAt = Date.now() + previewLifetime
      return read(signal)
    },
    logout(signal) {
      signedOut = true
      return read(signal)
    },
  }
}

// Fictional captured orders for a fixed sample week. No customer fields or live API.
export const sales = [
  { day: 'Mon', paise: 320000, orders: 6 },
  { day: 'Tue', paise: 545000, orders: 9 },
  { day: 'Wed', paise: 410000, orders: 7 },
  { day: 'Thu', paise: 715000, orders: 12 },
  { day: 'Fri', paise: 565000, orders: 10 },
  { day: 'Sat', paise: 840000, orders: 14 },
  { day: 'Sun', paise: 975000, orders: 16 },
]
export const fulfilment = [
  { label: 'Awaiting packing', count: 8, color: '#bd7634' },
  { label: 'Packing', count: 5, color: '#d5b976' },
  { label: 'Ready for dispatch', count: 6, color: '#9a9c63' },
  { label: 'Dispatched', count: 4, color: '#6c98a1' },
  { label: 'In transit', count: 10, color: '#489581' },
  { label: 'Delivered', count: 41, color: '#104d40' },
]
export const alerts = [
  { oil: 'Sesame oil', pack: '1 L', left: 2, image: 'sesame-oil' },
  { oil: 'Groundnut oil', pack: '1 L', left: 3, image: 'pure-peanut-oil' },
  { oil: 'Sunflower oil', pack: '1 L', left: 4, image: 'sunflower-oil' },
]
export const recent = [
  { id: 'S-1074', time: '16:42', paise: 125000, status: 'Awaiting packing' },
  { id: 'S-1073', time: '15:08', paise: 68000, status: 'Packing' },
  { id: 'S-1072', time: '14:26', paise: 49000, status: 'Ready for dispatch' },
  { id: 'S-1071', time: '12:18', paise: 92000, status: 'Dispatched' },
]
