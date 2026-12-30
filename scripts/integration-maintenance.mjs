import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  openSync,
  closeSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs'
import { resolve } from 'node:path'

// Called only by the managed launcher after its local database identity checks.
async function backup(port, container) {
  const target = new URL(process.env.DATABASE_URL_UNPOOLED)
  const docker = port === 5432
  if (docker) assert(/^[a-f0-9]{12,64}$/.test(container))
  const folder = resolve('../_backups', 'database-' + Date.now())
  mkdirSync(folder, { mode: 0o700 })
  const file = resolve(folder, 'mns_integration.dump')
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    USERPROFILE: process.env.USERPROFILE,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    TEMP: process.env.TEMP,
    PGPASSWORD: decodeURIComponent(target.password),
  }
  function run(command, args, mode) {
    const fd = openSync(file, mode, 0o600)
    try {
      const result = spawnSync(
        docker ? 'docker.exe' : command,
        docker
          ? ['exec', '-i', '--env', 'PGPASSWORD', container, command, ...args]
          : args,
        {
          env,
          windowsHide: true,
          stdio: mode === 'wx' ? ['ignore', fd, 'pipe'] : [fd, 'pipe', 'pipe'],
          maxBuffer: 16 * 1024 * 1024,
        },
      )
      assert.equal(result.status, 0)
      return result.stdout?.toString()
    } finally {
      closeSync(fd)
    }
  }
  run(
    'pg_dump',
    [
      '-Fc',
      '-w',
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-U',
      decodeURIComponent(target.username),
      '-d',
      'mns_integration',
    ],
    'wx',
  )
  const toc = run('pg_restore', ['--list'], 'r')
  for (const table of [
    'Order',
    'OrderItem',
    'Product',
    'ProductVariant',
    'Payment',
    'OrderPaymentAllocation',
    'NotificationLog',
    '_prisma_migrations',
  ])
    assert(toc.includes('TABLE DATA public ' + table + ' '))
  run(
    'pg_restore',
    ['--exit-on-error', '--file', docker ? '/dev/null' : 'NUL'],
    'r',
  )
  async function digest() {
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(file)) hash.update(bytes)
    return hash.digest('hex')
  }
  const sha = await digest()
  writeFileSync(file + '.sha256', sha + '  mns_integration.dump\n', {
    flag: 'wx',
  })
  assert.equal(await digest(), sha)
  console.log(
    'Backup verified by archive inventory, full decode and SHA-256:',
    folder,
  )
}

async function preserved(client) {
  const coconut = await client.product.findMany({
    where: { slug: { in: ['coconut', 'coconut-oil'] } },
    include: {
      images: { orderBy: { id: 'asc' } },
      variants: { orderBy: { id: 'asc' } },
    },
  })
  assert.equal(coconut.length, 1)
  // Compare inside the process. Never print customer data or put it in a report.
  const [history] = await client.$queryRaw`
    SELECT (SELECT md5(string_agg(md5((to_jsonb(o)-'guestAccessRevokedAt')::text),'' ORDER BY id)) FROM "Order" o) AS orders,
           (SELECT md5(string_agg(md5(to_jsonb(i)::text),'' ORDER BY id)) FROM "OrderItem" i) AS items`
  return createHash('sha256')
    .update(JSON.stringify({ coconut, history }))
    .digest('hex')
}

export async function maintain(client, port, container) {
  const before = await preserved(client)
  await backup(port, container)
  assert.equal(await preserved(client), before)
  const run = spawnSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { windowsHide: true, stdio: 'pipe' },
  )
  assert.equal(run.status, 0)
  assert.equal(await preserved(client), before)
  console.log(
    'Coconut product, variants, inventory, images and historical orders unchanged.',
  )
}
