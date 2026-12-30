import { createRequire } from 'node:module'
import { readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'

const role = process.argv[2]
const root = resolve('C:/Projects/mana-nela-siri-integration')
const site = 'http://127.0.0.1:5175'
const api = 'http://127.0.0.1:4005'
const requireBackend = createRequire(
  new URL('../backend/package.json', import.meta.url),
)

async function start() {
  assert.equal(process.cwd(), root)
  if (role === 'vite' || role === 'verify') {
    process.env.VITE_COMMERCE_MODE = 'api'
    process.env.VITE_API_BASE_URL = api
    const { createServer, isFileServingAllowed } = await import('vite')
    const server = await createServer({
      server: {
        ...(role === 'verify'
          ? { middlewareMode: true, hmr: false, watch: null }
          : {}),
        host: '127.0.0.1',
        port: 5175,
        strictPort: true,
        fs: {
          deny: [
            '.env',
            '.env.*',
            '*.{crt,pem}',
            '**/.git/**',
            '**/backend/**',
            '**/_backups/**',
          ],
        },
      },
    })
    const privateFile = resolve(
      root,
      'backend/.env.integration.local',
    ).replaceAll('\\', '/')
    assert(!isFileServingAllowed('/@fs/' + privateFile, server))
    assert(!isFileServingAllowed('/backend/.env.integration.local', server))
    if (role === 'vite') {
      await server.listen()
      return
    }
    await server.close()
    console.log('Vite blocks local integration configuration')
  }
  process.chdir(resolve(root, 'backend'))
  const local = parseEnv(readFileSync('.env.integration.local', 'utf8'))
  const base = parseEnv(readFileSync('.env', 'utf8'))
  process.loadEnvFile('.env.integration.local')
  process.loadEnvFile('.env')
  const env = process.env
  console.log(
    'Checking database target, test payment configuration and disabled WhatsApp',
  )
  for (const key of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
    const db = new URL(env[key])
    assert(['postgres:', 'postgresql:'].includes(db.protocol))
    assert(
      db.host === '127.0.0.1:5435' &&
        db.pathname === '/mns_integration' &&
        !db.hash,
    )
    for (const [key, value] of db.searchParams)
      assert(key === 'schema' && value === 'public')
  }
  for (const key of [
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
    'GUEST_PAYMENT_SECRET',
  ])
    assert(base[key] && env[key] === base[key])
  assert(env.RAZORPAY_CHECKOUT_METHODS === 'upi,card,netbanking')
  assert(
    env.SHIPPING_POLICY_JSON === local.SHIPPING_POLICY_JSON &&
      !env.SHIPPING_POLICY_FILE,
  )
  const rule = {
    eligibility: 'packedUnitsActualWeightOnly',
    maxGrams: 10000,
    additionalKg: 'ceil',
  }
  const zones = {
    500070: 'local',
    500049: 'withinState',
    534101: 'zoneMetro',
    110001: 'otherStates',
  }
  assert.deepEqual(JSON.parse(env.SHIPPING_POLICY_JSON), {
    version: 'integration-test-v1',
    verifiedTable: 'contract-reference-v1',
    ttlSeconds: 300,
    gst: 'finalPricesNoAddedTax',
    destinations: Object.fromEntries(
      Object.entries(zones).map(([pin, zone]) => [
        pin,
        { zone, standard: rule, express: rule },
      ]),
    ),
  })
  assert(
    env.NODE_ENV !== 'production' &&
      /^rzp_test_[a-zA-Z0-9]+$/.test(env.RAZORPAY_KEY_ID),
  )
  assert(
    env.RAZORPAY_KEY_SECRET && /^[a-f0-9]{64}$/i.test(env.GUEST_PAYMENT_SECRET),
  )
  assert(env.WA_ENABLED === 'false')
  Object.assign(env, {
    NODE_ENV: 'development',
    WA_ENABLED: 'false',
    PORT: '4005',
    ADMIN_ORIGIN: site,
    CORS_ORIGIN: site,
    MNS_LOCAL_ONLY: 'true',
  })
  // Keep the original four-PIN fixture guard above. Expand ONLY after
  // all isolated-database, test-Razorpay and local-mode checks passed.
  const fixturePolicy = JSON.parse(local.SHIPPING_POLICY_JSON)
  const postalPath = resolve(root, 'backend/private-data/india-post-directory-complete.json')
  assert.equal(resolve(env.POSTAL_DIRECTORY_FILE), postalPath)
  assert.equal(env.POSTAL_DIRECTORY_SHA256, 'aab097626a0323b0b46ab043123cde267aa4f72ee86d8224a4b6fdbf432b19c3')
  assert.equal(createHash('sha256').update(readFileSync(postalPath)).digest('hex'), 'aab097626a0323b0b46ab043123cde267aa4f72ee86d8224a4b6fdbf432b19c3')
  const expandedFile = resolve(root, 'backend/private-data/shipping-policy-integration-nationwide.json')
  const expandedBytes = readFileSync(expandedFile)
  assert.equal(createHash('sha256').update(expandedBytes).digest('hex'), '7fd41cd6fd46d0e27e481a7207e5874cbd75003ae62b987b63f47a69ffb06a87')
  const expandedPolicy = JSON.parse(expandedBytes.toString('utf8'))
  assert.equal(expandedPolicy.version, 'integration-test-v1')
  assert.equal(Object.keys(expandedPolicy.destinations).length, 19434)
  // No persistent env changes. File and inline policy are mutually exclusive.
  delete env.SHIPPING_POLICY_JSON
  env.SHIPPING_POLICY_FILE = expandedFile
  console.log('Isolated nationwide shipping TEST fixture: 19434 destinations; NOT production-approved.')
  if (role === 'verify') {
    const { env: compiled } =
      await import('../backend/dist/managed/config/env.js')
    const { shippingPolicy } =
      await import('../backend/dist/managed/services/shipping-policy.js')
    assert(
      compiled.PORT === 4005 &&
        compiled.DATABASE_URL === env.DATABASE_URL &&
        compiled.RAZORPAY_WEBHOOK_SECRET === base.RAZORPAY_WEBHOOK_SECRET,
    )
    assert.deepEqual(shippingPolicy(), expandedPolicy)
    const { default: health } =
      await import('../backend/dist/managed/routes/health.routes.js')
    const live = health.stack.find(layer => layer.route?.path === '/live')
    const response = await new Promise((done, reject) =>
      live.handle(
        { method: 'GET' },
        {
          status() {
            return this
          },
          json: done,
        },
        reject,
      ),
    )
    assert(response.checkoutContract === 'structured-address-v1')
    console.log('Compiled health handler verified structured-address-v1')
    return
  }
  if (role === 'api') return import('../backend/dist/managed/server.js')
  if (role === 'worker') {
    env.MNS_MANAGED_WORKER = 'true'
    return import('../backend/dist/managed/inventory-worker/index.js')
  }
  const { PrismaClient } = requireBackend('@prisma/client')
  const client = new PrismaClient({ log: [] })
  try {
    console.log('Checking PostgreSQL identity')
    const [identity] =
      await client.$queryRaw`SELECT current_database() AS name, inet_server_port() AS port`
    const port = Number(process.argv[3])
    assert(
      [5432, 5435].includes(port) &&
        identity.name === 'mns_integration' &&
        identity.port === port,
    )
    if (role === 'sesame' || role === 'sesame-images') {
      const { repairSesame } = await import('./repair-sesame.mjs')
      let input = ''
      process.stdin.setEncoding('utf8')
      for await (const chunk of process.stdin) input += chunk
      const credentials = JSON.parse(input)
      assert(credentials.email && credentials.password)
      const imagesFolder =
        role === 'sesame-images' ? process.argv[4] : undefined
      if (role === 'sesame-images') assert(imagesFolder)
      await repairSesame({ client, api, site, credentials, imagesFolder })
      return
    }
    console.log(
      'Checking migration history, guest access column and stock invariants',
    )
    const applied =
      await client.$queryRaw`SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" WHERE rolled_back_at IS NULL`
    const dirs = readdirSync('prisma/migrations', {
      withFileTypes: true,
    }).filter(d => d.isDirectory())
    const planning = role === 'catalogue-plan' || role === 'maintain'
    const approved = new Set([
      '20261226040000_guest_history',
      '20261226060000_oil_catalogue',
      '20261226070000_admin_channel',
      '20261226071000_paid_inbox',
    ])
    const pending = dirs
      .filter(d => !applied.some(m => m.migration_name === d.name))
      .map(d => d.name)
    assert.equal(applied.length + pending.length, dirs.length)
    assert(pending.every(name => planning && approved.has(name)))
    for (const name of approved) assert(dirs.some(d => d.name === name))
    for (const { name } of dirs) {
      if (pending.includes(name)) continue
      const migration = applied.find(m => m.migration_name === name)
      const sql = readFileSync(
        'prisma/migrations/' + name + '/migration.sql',
        'utf8',
      ).replaceAll('\r\n', '\n')
      assert(
        migration?.finished_at &&
          [sql, sql.replaceAll('\n', '\r\n')].some(
            s =>
              createHash('sha256').update(s).digest('hex') ===
              migration.checksum,
          ),
      )
    }
    if (planning) {
      console.log('Approved pending migrations:', pending.join(', ') || 'none')
      if (role === 'maintain') {
        assert.equal(process.argv[5], '--authorized-final-acceptance')
        const { maintain } = await import('./integration-maintenance.mjs')
        await maintain(client, port, process.argv[4])
      }
      return
    }
    await client.$queryRaw`SELECT "guestAccessRevokedAt" FROM "Order" LIMIT 0`
    assert.equal(
      await client.productVariant.count({
        where: { stockQuantity: { lt: 0 } },
      }),
      0,
    )
    const duplicates =
      await client.$queryRaw`SELECT 1 FROM "StockReservation" WHERE status='ACTIVE' GROUP BY "orderId","productVariantId" HAVING count(*)>1 LIMIT 1`
    assert(!duplicates.length)
    console.log(
      'Verified isolated database, migrations, stock, active hold uniqueness and test configuration.',
    )
    const missing =
      await client.$queryRaw`SELECT a.id FROM "VerifiedPaidAllocation" a
      LEFT JOIN "NotificationLog" n ON n."allocationId" = a.id AND n."orderId"=a."orderId"
      GROUP BY a.id HAVING count(n.id) <> 1 LIMIT 1`
    assert.equal(missing.length, 0)
    const unmatched = await client.$queryRaw`SELECT 1 FROM "NotificationLog" n
      LEFT JOIN "OrderPaymentAllocation" a ON a.id=n."allocationId" AND a."orderId"=n."orderId"
      WHERE n.channel='ADMIN' AND a.id IS NULL LIMIT 1`
    assert.equal(unmatched.length, 0)
    console.log('Verified one durable notice per verified allocation.')
    if (role === 'browser') {
      const oils = await client.product.findMany({
        include: { variants: true },
      })
      for (const [name, price] of Object.entries({
        'Peanut Oil': 55000,
        'Sunflower Oil': 67500,
        'Kusuma Oil': 67500,
        'White Sesame Oil (White Nuvvula Oil)': 85000,
        'Black Sesame Oil (Black Nuvvula Oil)': 85000,
      })) {
        const product = oils.find(p => p.name === name)
        assert.equal(
          product?.variants.find(v => v.capacityMl === 1000)?.pricePaise,
          price,
        )
        if (name.includes('Sesame')) {
          const white = name.startsWith('White')
          assert.equal(
            product.slug,
            white ? 'white-sesame-oil' : 'black-sesame-oil',
          )
          assert(
            product.variants
              .find(v => v.capacityMl === 1000)
              .sku.startsWith(white ? 'MNS-WSES' : 'MNS-BSES'),
          )
        }
      }
      const legacySesame = oils.find(p =>
        ['sesame', 'sesame-oil'].includes(p.slug),
      )
      assert(
        legacySesame &&
          ['Unpublished', 'Archived'].includes(legacySesame.status),
        'Legacy sesame must exist and remain unpublished or archived',
      )
      const coconut = oils.find(p =>
        ['coconut', 'coconut-oil'].includes(p.slug),
      )
      for (const litres of [1, 2, 5])
        assert.equal(
          coconut?.variants.find(v => v.capacityMl === litres * 1000)
            ?.pricePaise,
          45000 * litres,
        )
      const { shippingPolicy } =
        await import('../backend/dist/managed/services/shipping-policy.js')
      const policy = shippingPolicy()
      assert(policy)
      const { accept } = await import('./browser-acceptance.mjs')
      let input = ''
      process.stdin.setEncoding('utf8')
      for await (const chunk of process.stdin) input += chunk
      const credentials = JSON.parse(input)
      assert(credentials.email && credentials.password && credentials.sku)
      await accept({ site, api, policy: fixturePolicy, client, credentials })
    } else assert.equal(role, 'check')
  } finally {
    await client.$disconnect()
  }
}
start().catch((error) => {
  console.error('INTEGRATION FAILURE TYPE:', error?.name ?? 'Unknown')
  const locations = String(error?.stack ?? '')
    .match(/(?:browser-acceptance|integration|catalogue-acceptance)\.mjs:\d+:\d+/g)
  console.error('INTEGRATION FAILURE LOCATIONS:', locations ?? [])
  const code = error?.code
  if (typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code))
    console.error('INTEGRATION FAILURE CODE:', code)
  console.error(
    'Integration ' +
      role +
      ' failed. Check isolated configuration, migrations and last reported step.',
  )
  process.exitCode = 1
})
