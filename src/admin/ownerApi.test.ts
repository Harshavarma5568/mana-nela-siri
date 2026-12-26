import { it, expect, vi, afterEach } from 'vitest'
import { ownerApi, AccessDenied } from './ownerApi'
import { Conflict, InvalidEdit } from './validation'

const origin = 'http://127.0.0.1:4005'
const token = 'a'.repeat(43)
const signal = new AbortController().signal
const active = {
  status: 'active',
  ownerId: 'id',
  role: 'owner',
  expiresAt: Date.now() + 60000,
  csrfToken: token,
}
const stock = {
  kind: 'adjust',
  variantId: 'variant',
  key: 'stable',
  operation: 'Add',
  units: 1,
  reason: 'receipt',
} as const
function setup() {
  const send = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', send)
  const expire = vi.fn()
  const api = ownerApi(origin, expire)
  return { api, expire, send }
}
afterEach(() => {
  vi.unstubAllGlobals()
})
it('includes cookies and login CSRF, rotates to session CSRF and clears it on logout', async () => {
  const { send, api } = setup()
  send
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(Response.json({ status: 'unauthorized' }))
  await api.authenticate(signal, {
    email: 'a@example.test',
    password: ' test ',
  })
  expect(send).toHaveBeenCalledWith(
    origin + '/api/admin/login',
    expect.objectContaining({
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      headers: expect.objectContaining({ 'X-Admin-CSRF': 'login' }),
    }),
  )
  await api.end()
  expect(send.mock.calls[1][1]?.headers).toMatchObject({
    'X-Admin-CSRF': token,
  })
  await expect(api.end()).rejects.toThrow(AccessDenied)
})
it('restores a session and sends password change only in the protected body', async () => {
  const { send, api } = setup()
  send
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(Response.json({ status: 'unauthorized' }))
  await api.authenticate(signal)
  expect(send.mock.calls[0][0]).toBe(origin + '/api/admin/session')
  const change = {
    currentPassword: ' current ',
    newPassword: ' new test value ',
  }
  await api.end(change)
  expect(send.mock.calls[1]).toMatchObject([
    origin + '/api/admin/password',
    { body: JSON.stringify(change), headers: { 'X-Admin-CSRF': token } },
  ])
})
it.each([401, 403])('locks on access failure %i', async status => {
  const { send, api, expire } = setup()
  send
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(new Response(null, { status }))
  await api.authenticate(signal)
  await expect(api.request(null, signal)).rejects.toThrow(AccessDenied)
  expect(expire).toHaveBeenCalledOnce()
  await expect(api.end()).rejects.toThrow(AccessDenied)
})
it('rejects malformed auth, insecure remote origins and invalid catalogue responses', async () => {
  const { send, api } = setup()
  expect(() => ownerApi('http://example.com', vi.fn())).toThrow()
  send
    .mockResolvedValueOnce(Response.json({ ...active, csrfToken: '' }))
    .mockResolvedValueOnce(Response.json({ status: 200, data: {} }))
  await expect(api.authenticate(signal)).rejects.toThrow()
  await expect(api.request(null, signal)).rejects.toThrow()
})
it('keeps the revision and adjustment key through uncertain delivery and surfaces conflicts', async () => {
  const { send, api } = setup()
  send
    .mockResolvedValueOnce(Response.json(active))
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
  await api.authenticate(signal)
  const request = { revision: 9, command: stock }
  await expect(api.request(request, signal)).rejects.toThrow()
  await expect(api.request(request, signal)).rejects.toThrow(Conflict)
  for (const [, init] of send.mock.calls.slice(1))
    expect(init?.body).toBe(JSON.stringify(request))
})
it('preserves root asset paths on product edits and reports rejected publication', async () => {
  const { send, api } = setup()
  const value = {
    name: 'Oil',
    slug: 'oil',
    categoryId: 'c',
    description: 'Oil',
    seoTitle: '',
    seoDescription: '',
    images: [
      {
        id: 'i',
        imageUrl: '/optimized/oil.webp',
        sortOrder: 0,
        altText: 'Oil',
      },
    ],
  }
  const data = {
    revision: 3,
    inventory: { rows: [], movements: [] },
    categories: [{ id: 'c', visible: true, name: 'Oil', slug: 'oil' }],
    products: [{ ...value, id: 'p', variantIds: [], status: 'Draft' }],
  }
  send
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(Response.json({ status: 200, data }))
    .mockResolvedValueOnce(
      Response.json({ status: 200, data: { ...data, revision: 4 } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
  await api.authenticate(signal)
  const snapshot = await api.request(null, signal)
  await api.request(
    {
      revision: 3,
      command: {
        kind: 'product',
        id: 'p',
        value: { ...value, images: snapshot.products[0].images },
      },
    },
    signal,
  )
  expect(send.mock.calls[2][1]?.body).toContain('"/optimized/oil.webp"')
  await expect(
    api.request(
      { revision: 4, command: { kind: 'status', id: 'p', action: 'Publish' } },
      signal,
    ),
  ).rejects.toThrow(InvalidEdit)
})
it('loads paged adjustments independently of the current balance', async () => {
  const { send, api } = setup()
  const adjustment = {
    ...stock,
    sku: 'sku',
    actor: 'owner',
    at: 1,
    before: 1,
    after: 2,
    reserved: 0,
  }
  send.mockResolvedValueOnce(
    Response.json({ page: 2, data: [{ id: 'm', adjustment }] }),
  )
  expect(await api.movements(2, signal)).toEqual([{ ...adjustment, id: 'm' }])
})

it('discards mutation authority at local expiry', async () => {
  const { api, send } = setup()
  send.mockResolvedValueOnce(Response.json(active))
  await api.authenticate(signal)
  api.forget()
  await expect(
    api.request({ revision: 1, command: stock }, signal),
  ).rejects.toThrow(AccessDenied)
  expect(send).toHaveBeenCalledOnce()
})

it.each([
  () => Response.json(active, { status: 401 }),
  () => Response.json({ ...active, csrfToken: 'b'.repeat(43) }),
  () => Response.json({ ...active, expiresAt: 1 }),
])(
  'locks on return after session revocation, replacement or expiry',
  async response => {
    const { api, send, expire } = setup()
    send
      .mockResolvedValueOnce(Response.json(active))
      .mockResolvedValueOnce(response())
    await api.authenticate(signal)
    await expect(api.revalidate(signal)).rejects.toThrow()
    expect(expire).toHaveBeenCalledTimes(1)
    await expect(api.end()).rejects.toThrow(AccessDenied)
    expect(send).toHaveBeenCalledTimes(2)
  },
)
it('keeps the same session active after returning to a tab', async () => {
  const { api, send, expire } = setup()
  send
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(Response.json(active))
  await api.authenticate(signal)
  await api.revalidate(signal)
  expect(expire).not.toHaveBeenCalled()
})
