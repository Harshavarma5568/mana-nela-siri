// Node 22+. Fixed local targets only. No cookies, owner credentials or writes.
import assert from 'node:assert/strict'
import { checkPublicCatalogue } from '../scripts/catalogue-acceptance.mjs'

const origin = 'http://127.0.0.1:5175'
const root = origin + '/mana-nela-siri/'
const api = 'http://127.0.0.1:4005/api/'
let failed = false
async function check(label, run) {
  try {
    await run()
    console.log('PASS', label)
  } catch (error) {
    failed = true
    // Never print payloads, response headers or assertion values.
    console.error('FAIL', label, error.cause?.code ?? error.name)
  }
}
async function get(path, status = 200) {
  const response = await fetch(api + path, {
    headers: { Origin: origin },
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  })
  assert.equal(response.status, status)
  const allow = response.headers.get('access-control-allow-origin')
  if (path.startsWith('admin/')) {
    assert.equal(allow, origin)
    assert.equal(
      response.headers.get('access-control-allow-credentials'),
      'true',
    )
    assert.match(response.headers.get('cache-control') ?? '', /no-store/)
  } else assert.ok(allow === origin || allow === '*')
  return response.json()
}
await check('API readiness', async () => {
  const value = await get('health/ready')
  assert.equal(value.service, 'MANA NELA SIRI API')
  assert.equal(value.database, 'connected')
  assert.equal(value.status, 'ready')
})
if (failed) process.exit(1)
for (const page of ['', 'admin']) {
  await check(page || 'storefront shell', async () => {
    const response = await fetch(root + page, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    assert.equal(response.status, 200)
    assert.match(await response.text(), /id=["']root["']/)
  })
}
await check('public settings', async () => {
  const { success, data } = await get('settings')
  assert.equal(success, true)
  assert.ok(data.store && data.title)
  for (const field of ['address', 'business', 'policy', 'stock', 'csrfToken'])
    assert.ok(!Object.hasOwn(data, field))
})
await check('six published varieties and independent 1L details', () =>
  checkPublicCatalogue(get),
)
for (const path of [
  'session',
  'orders',
  'operations',
  'payments',
  'notifications',
  'audit',
  'settings',
  'reports',
  'exports/sales',
]) {
  await check('anonymous denial ' + path, async () => {
    const body = await get('admin/' + path, 401)
    assert.equal(body.status, 'unauthorized')
    assert.ok(!('data' in body || 'csrfToken' in body))
  })
}
console.log(
  'HTTP checks only. Database identity and UI workflows still require manual verification.',
)
process.exitCode = failed ? 1 : 0
