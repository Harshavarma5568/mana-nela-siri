import { commerceConfig } from '../catalogueApi'
import { it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { OrderBoard, column } from './OrderBoard'
import { advance } from './BusinessRecords'
import { sequence } from './orders'
import { guestAccess } from '../LiveReceipt'
import { decodePublic } from '../publicSettings'
import { ownerApi } from './ownerApi'
const origin = 'https://example.test'
const row = {
  id: 'order',
  payment: 'CAPTURED',
  verified: true,
  reconciliation: 'CLEAR',
  history: [{ stage: sequence[0] }],
}
afterEach(() => vi.unstubAllGlobals())
it('requires a clean capture and contiguous history', () => {
  for (const patch of [
    { payment: 'PENDING' },
    { verified: false },
    { reconciliation: 'REQUIRED' },
    { history: [] },
    { history: [{ stage: 'packing' }] },
  ])
    expect(advance({ ...row, ...patch }, 1, new FormData())).toBeUndefined()
})
it('sends the revision and measurements only at packing and booking only at dispatch', () => {
  const f = new FormData()
  for (const [k, v] of Object.entries({
    date: '2026-12-20',
    note: 'Packed',
    packedWeightGrams: '250',
    lengthMm: '150',
    widthMm: '100',
    heightMm: '80',
    number: 'AA123456789IN',
    deliveryConfirmed: 'on',
  }))
    f.set(k, v)
  sequence.forEach((_, i) => {
    const result = advance(
      { ...row, history: sequence.slice(0, i + 1).map(stage => ({ stage })) },
      7,
      f,
    )
    if (i === 5) return expect(result).toBeUndefined()
    expect(result?.revision).toBe(7)
    expect(result?.change.stage).toBe(sequence[[2, 2, 3, 5, 5][i]])
    expect(result?.change.parcel?.packedWeightGrams).toBe(
      i <= 1 ? 250 : undefined,
    )
    expect(result?.change.shipment).toEqual(
      i === 2 ? { number: 'AA123456789IN' } : null,
    )
    expect(result?.change.deliveryConfirmed).toBe(i >= 3 ? true : undefined)
  })
})
it('renders four columns with drag and button controls only on movable cards', () => {
  const rows = sequence.map((_, i) => ({
    ...row,
    id: 'order-' + i,
    customer: 'Test',
    date: '2026-12-20',
    time: '12:00',
    totalPaise: 100,
    history: sequence.slice(0, i + 1).map(stage => ({ stage })),
  }))
  const html = renderToStaticMarkup(
    createElement(OrderBoard, {
      rows,
      revision: 7,
      busy: false,
      open: vi.fn(),
      save: vi.fn(),
    }),
  )
  for (const name of ['New Orders', 'Packed', 'Dispatched', 'Delivered']) {
    expect(html).toContain('aria-label="' + name + '"')
  }
  expect(html.match(/draggable="true"/g)).toHaveLength(5)
  expect(html.match(/Move to /g)).toHaveLength(5)
  expect(html).not.toContain('undefined')
})
it('groups the six stages and only proposes moves from the server snapshot', () => {
  sequence.forEach((_, i) => {
    const card = {
      ...row,
      history: sequence.slice(0, i + 1).map(stage => ({ stage })),
    }
    const form = new FormData()
    expect(column(card, 7)).toBe([0, 0, 1, 2, 2, 3][i])
    const body = advance(card, 7, form)
    if (i < 2) {
      expect(body?.change.stage).toBe('ready_for_dispatch')
      expect(body?.change).not.toHaveProperty('parcel')
      expect(body?.change).not.toHaveProperty('date')
    } else expect(body).toBeUndefined()
    if (i === 2) {
      form.set('number', 'invalid')
      expect(advance(card, 7, form)).toBeUndefined()
      form.set('number', 'ee123456785in')
      expect(advance(card, 7, form)?.change.shipment).toEqual({
        number: 'EE123456785IN',
      })
    }
    expect(column(card, 7)).toBe([0, 0, 1, 2, 2, 3][i])
  })
})
it('uses guest bearer headers without cookies or redirects', async () => {
  const fetcher = vi.fn().mockResolvedValue({ status: 404 })
  vi.stubGlobal('fetch', fetcher)
  const access = guestAccess(origin, 'proof')
  for (const read of [access.order, access.shipment])
    await read(
      { proof: access.proof, orderNumber: 'ref' },
      new AbortController().signal,
    )
  expect(fetcher.mock.calls.map(c => String(c[0]))).toEqual(
    ['confirmation', 'tracking'].map(k => origin + '/api/orders/' + k),
  )
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    credentials: 'omit',
    redirect: 'error',
    headers: { Authorization: 'Bearer proof' },
    body: '{"orderNumber":"ref"}',
  })
})
it('rejects social link impersonation', () => {
  const data = {
    store: 'Store',
    title: 'Title',
    description: '',
    email: '',
    phone: '',
    instagram: 'https://instagram.com/name',
    youtube: 'https://youtube.com/@name',
  }
  expect(decodePublic({ success: true, data }).links).toHaveLength(2)
  expect(() =>
    decodePublic({
      success: true,
      data: { ...data, youtube: 'https://youtube.com.evil.test/name' },
    }),
  ).toThrow()
})
it('refuses exports outside the allowlist and non CSV responses', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({}))
  vi.stubGlobal('fetch', fetcher)
  const api = ownerApi(origin, vi.fn())
  for (const kind of ['../settings', 'sales'])
    await expect(
      api.csv(kind, '', new AbortController().signal),
    ).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('restricts plaintext guest traffic to local development', () => {
  expect(commerceConfig('api', 'http://example.org').mode).toBe('invalid')
  expect(commerceConfig('api', 'http://127.0.0.1:4005').mode).toBe('api')
})
