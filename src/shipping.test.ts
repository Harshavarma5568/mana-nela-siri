import { it, expect, vi } from 'vitest'
import { apiQuote, requestQuote, quoteLifetime } from './shipping'
import { validPin } from './delivery'

const request = {
  pincode: '500070',
  items: [{ productVariantId: 'fixture', quantity: 2 }],
}
const standard = {
  serviceId: 'standard',
  serviceName: 'India Post Parcel',
  available: true,
  quoteId: 'q1',
  shippingFeePaise: 1234,
  unavailableReason: null,
  expiresAt: '2026-12-25T00:01:00Z',
}
const express = {
  ...standard,
  serviceId: 'express',
  serviceName: 'Speed Post Parcel',
  quoteId: 'q2',
  expiresAt: '2026-12-25T00:02:00Z',
}
const unavailable = {
  ...express,
  available: false,
  quoteId: null,
  shippingFeePaise: null,
  expiresAt: null,
  unavailableReason: 'Unavailable',
}
const data = {
  destination: request.pincode,
  serverTime: '2026-12-25T00:00:00Z',
  options: [standard, express],
}
const read = (patch: Record<string, unknown>) =>
  requestQuote(
    async () => ({ success: true, data: { ...data, ...patch } }),
    request,
    new AbortController().signal,
  )

it('accepts only six ASCII digits with a nonzero first digit', () => {
  expect(validPin('500070')).toBe(true)
  for (const pin of [
    '',
    '000000',
    '50007',
    '5000700',
    '50007a',
    ' 500070',
    '500070 ',
  ])
    expect(validPin(pin)).toBe(false)
})
it('uses server time and earliest expiry', async () => {
  expect(quoteLifetime(await read({}))).toBe(60000)
  expect(quoteLifetime(await read({ serverTime: standard.expiresAt }))).toBe(0)
})
it('accepts restricted or unavailable services without fees', async () => {
  const quote = await read({ options: [standard, unavailable] })
  expect(quote.options[1].available).toBe(false)
  expect(quoteLifetime(quote)).toBe(60000)
  const none = await read({
    options: [
      {
        ...unavailable,
        serviceId: 'standard',
        serviceName: standard.serviceName,
      },
      unavailable,
    ],
  })
  expect(none.options.some(o => o.available)).toBe(false)
})
it.each([
  { destination: '123456' },
  { serverTime: 'bad' },
  { options: null },
  { options: [standard] },
  { options: [standard, standard] },
  ...[
    null,
    { ...unavailable, shippingFeePaise: 1 },
    { ...express, expiresAt: '2026-02-30T00:00:00Z' },
    { ...express, quoteId: 'q1' },
    { ...express, serviceName: 'Other' },
    { ...express, available: 'true' },
    ...[0, -1, 1.3, Number.MAX_SAFE_INTEGER + 1, '100', null].map(
      shippingFeePaise => ({ ...express, shippingFeePaise }),
    ),
  ].map(option => ({ options: [standard, option] })),
])('rejects invalid quote %#', async patch => {
  await expect(read(patch)).rejects.toThrow()
})
it('rejects cancelled requests and failed envelopes', async () => {
  const source = vi.fn(async () => ({ success: false, data }))
  await expect(
    requestQuote(source, request, AbortSignal.abort()),
  ).rejects.toThrow()
  expect(source).not.toHaveBeenCalled()
  await expect(
    requestQuote(source, request, new AbortController().signal),
  ).rejects.toThrow()
})

it('posts a private quote request and rejects HTTP, malformed and aborted results', async () => {
  const url = 'https://fixture.invalid'
  const api = apiQuote(url)
  const controller = new AbortController()
  const signal = controller.signal
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ success: true, data }))
    .mockResolvedValueOnce(
      Response.json({ success: true, data }, { status: 500 }),
    )
    .mockResolvedValueOnce(Response.json({ success: true }))
  vi.stubGlobal('fetch', fetcher)
  try {
    await requestQuote(api, request, signal)
    expect(fetcher).toHaveBeenCalledWith(new URL('/api/shipping/quote', url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal,
    })
    for (let i = 0; i < 2; i++)
      await expect(requestQuote(api, request, signal)).rejects.toThrow()
    controller.abort()
    await expect(requestQuote(api, request, signal)).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(() => apiQuote('https://guest@fixture.invalid')).toThrow()
  } finally {
    vi.unstubAllGlobals()
  }
})
