import { DatabaseSync } from 'node:sqlite'
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import {
  createECDH,
  generateKeyPairSync,
  createDecipheriv,
  randomBytes,
  verify,
  hkdfSync,
} from 'node:crypto'
import { readFileSync } from 'node:fs'
import { vapid, deliver, deviceSchema } from './webPush.js'

mock.module(new URL('../config/prisma.ts', import.meta.url), {
  namedExports: { prisma: {} },
})
const { processJob, outcome } = await import('./pushQueue.js')
const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const config = vapid({
  PUSH_PRIVATE_KEY: keys.privateKey.export({ format: 'jwk' }).d,
  PUSH_CONTACT: 'mailto:push@example.org',
})!
const client = createECDH('prime256v1')
const device = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/sample',
  auth: randomBytes(16).toString('base64url'),
  p256dh: client.generateKeys().toString('base64url'),
}

test('accepted push has a verifiable VAPID signature, decryptable order and stable collapse topic', async () => {
  const topics = new Set<string>()
  for (let i = 0; i < 2; i++) {
    const status = await deliver(
      config,
      device,
      'MNS-1',
      async (url, options) => {
        assert.equal(url, device.endpoint)
        assert.equal(options?.redirect, 'error')
        const headers = new Headers(options.headers)
        topics.add(headers.get('topic')!)
        const token = headers.get('authorization')!.split(',')[0].slice(8)
        const [head, payload, signature] = token.split('.')
        assert.ok(
          verify(
            'sha256',
            Buffer.from(head + '.' + payload),
            { key: keys.publicKey, dsaEncoding: 'ieee-p1363' },
            Buffer.from(signature, 'base64url'),
          ),
        )
        assert.equal(
          JSON.parse(Buffer.from(payload, 'base64url').toString()).aud,
          'https://fcm.googleapis.com',
        )
        const bytes = Buffer.from(options.body as Uint8Array)
        assert.equal(bytes.readUInt32BE(16), 4096)
        const server = bytes.subarray(21, 86)
        const secret = client.computeSecret(server)
        const info = Buffer.concat([
          Buffer.from('WebPush: info\0'),
          client.getPublicKey(),
          server,
        ])
        const input = Buffer.from(
          hkdfSync(
            'sha256',
            secret,
            Buffer.from(device.auth, 'base64url'),
            info,
            32,
          ),
        )
        const derive = (label: string, size: number) =>
          Buffer.from(
            hkdfSync('sha256', input, bytes.subarray(0, 16), label, size),
          )
        const decoder = createDecipheriv(
          'aes-128-gcm',
          derive('Content-Encoding: aes128gcm\0', 16),
          derive('Content-Encoding: nonce\0', 12),
        )
        decoder.setAuthTag(bytes.subarray(-16))
        assert.equal(
          Buffer.concat([
            decoder.update(bytes.subarray(86, -16)),
            decoder.final(),
          ]).toString(),
          'MNS-1\x02',
        )
        return new Response(null, { status: 201 })
      },
    )
    assert.equal(outcome(status, 1), 'accepted')
  }
  assert.equal(topics.size, 1)
})
test('reject arbitrary destinations and invalid key material', () => {
  for (const endpoint of [
    'http://localhost/',
    'https://fcm.googleapis.com@localhost/fcm/send/a',
    'https://fcm.googleapis.com.evil.test/fcm/send/a',
    device.endpoint + '/../a',
    device.endpoint + '?next=x',
  ]) {
    assert.equal(deviceSchema.safeParse({ ...device, endpoint }).success, false)
  }
  assert.equal(
    deviceSchema.safeParse({ ...device, p256dh: 'A'.repeat(87) }).success,
    false,
  )
})
test('bounded retries and terminal rejections', () => {
  for (const status of [0, 408, 429, 502]) {
    assert.equal(outcome(status, 4), 'retry')
    assert.equal(outcome(status, 5), 'failed')
  }
  assert.equal(outcome(403, 1), 'failed')
})
test('revoked devices and failed payments cannot reach transport; expired endpoints are deleted', async () => {
  for (const state of ['revoked', 'failed', 'expired', 'success']) {
    let sent = 0
    const db = {
      $queryRaw(sql: TemplateStringsArray) {
        const query = sql.join('?')
        assert.doesNotMatch(query, /AdminSession|idleExpiresAt/)
        assert.match(query, /u."isActive" AND u.role='OWNER'/)
        assert.match(query, /JOIN "VerifiedPaidAllocation"/)
        return ['revoked', 'failed'].includes(state)
          ? []
          : [{ ...device, orderNumber: 'MNS-1' }]
      },
      $executeRaw(sql: TemplateStringsArray, ...args: unknown[]) {
        if (state === 'expired') {
          assert.match(sql[0], /DELETE FROM "PushDevice"/)
          assert.deepEqual(args, ['device'])
        } else
          assert.equal(args[1], state === 'success' ? 'accepted' : 'blocked')
      },
    }
    await processJob(
      { device: 'device', notice: 'notice', attempts: 1 },
      config,
      db as unknown as NonNullable<Parameters<typeof processJob>[2]>,
      async () => {
        sent++
        return state === 'expired' ? 410 : 201
      },
    )
    assert.equal(sent, ['revoked', 'failed'].includes(state) ? 0 : 1)
  }
})

// Exercise the actual SQL predicates in memory. PostgreSQL's trigger wrappers,
// locking and deferred payment commit still need staging validation.
const migration = readFileSync(
  'prisma/migrations/20261230120000_admin_push/migration.sql',
  'utf8',
)
function fixture() {
  assert.doesNotMatch(migration, /AdminSession|idleExpiresAt/)
  assert.match(migration, /REFERENCES "AdminUser"\(id\) ON DELETE CASCADE/)
  assert.match(migration, /PRIMARY KEY \(notice,device\)/)
  assert.match(migration, /REFERENCES "PushDevice"\(id\) ON DELETE CASCADE/)
  const enqueue = migration.match(
    /INSERT INTO "PushDelivery"[\s\S]*?DO NOTHING;/,
  )?.[0]
  const condition = migration.match(
    /push_revoke[\s\S]*?WHEN (\([\s\S]*?\))\s+EXECUTE/,
  )?.[1]
  const revoke = migration.match(/DELETE FROM "PushDevice"[^;]+;/)?.[0]
  assert.ok(enqueue && condition && revoke)
  const sql = new DatabaseSync(':memory:')
  sql.exec(`
    CREATE TABLE AdminUser(id TEXT PRIMARY KEY, isActive INTEGER, role TEXT, passwordHash TEXT);
    CREATE TABLE AdminSession(adminId TEXT,idleExpiresAt INTEGER,expiresAt INTEGER);
    CREATE TABLE PushDevice(id TEXT PRIMARY KEY,adminId TEXT,endpoint TEXT,auth TEXT,p256dh TEXT);
    CREATE TABLE NotificationLog(id TEXT PRIMARY KEY,allocationId TEXT,orderId TEXT);
    CREATE TABLE VerifiedPaidAllocation(id TEXT,orderId TEXT);
    CREATE TABLE "Order"(id TEXT,orderNumber TEXT);
    CREATE TABLE PushDelivery(notice TEXT,device TEXT REFERENCES PushDevice(id) ON DELETE CASCADE,attempts INTEGER DEFAULT 1,due INTEGER DEFAULT 10,outcome TEXT,PRIMARY KEY(notice,device));
    CREATE TRIGGER paid AFTER INSERT ON NotificationLog BEGIN ${enqueue} END;
    CREATE TRIGGER revoke AFTER UPDATE ON AdminUser WHEN ${condition} BEGIN ${revoke} END;
    INSERT INTO AdminUser VALUES ('owner',1,'OWNER','old');
    INSERT INTO AdminSession VALUES ('owner',30,480);
    INSERT INTO PushDevice VALUES ('phone','owner','endpoint','key','point'),('desktop','owner','second','key','point');
    INSERT INTO "Order" VALUES ('order','MNS-1');
    INSERT INTO VerifiedPaidAllocation VALUES ('verified','order');
  `)
  sql.function('clock_timestamp', () => 1)
  return sql
}

for (const field of ['idleExpiresAt', 'expiresAt']) {
  test('delivery survives ' + field + ' and session cleanup', async t => {
    const sql = fixture()
    t.after(() => sql.close())
    sql.exec(`UPDATE AdminSession SET ${field}=0;
      INSERT INTO NotificationLog VALUES ('failed',NULL,'order'),('paid','verified','order');
      DELETE FROM AdminSession;`)
    assert.deepEqual(
      sql
        .prepare('SELECT notice FROM PushDelivery')
        .all()
        .map(row => row.notice),
      ['paid', 'paid'],
    )
    const db = {
      $queryRaw(parts: TemplateStringsArray, ...values: string[]) {
        return sql.prepare(parts.join('?')).all(...values)
      },
      $executeRaw(parts: TemplateStringsArray, ...values: string[]) {
        sql.prepare(parts.join('?')).run(...values)
      },
    }
    let sent = 0
    await processJob(
      { device: 'phone', notice: 'paid', attempts: 1 },
      config,
      db as unknown as NonNullable<Parameters<typeof processJob>[2]>,
      async (_, target, number) => {
        assert.equal(target.endpoint, 'endpoint')
        assert.equal(number, 'MNS-1')
        sent++
        return 201
      },
    )
    assert.equal(sent, 1)
  })
}

for (const change of ["passwordHash='new'", 'isActive=0', "role='STAFF'"]) {
  test('device registrations and queued alerts revoked on ' + change, t => {
    const sql = fixture()
    t.after(() => sql.close())
    sql.exec("INSERT INTO NotificationLog VALUES ('paid','verified','order')")
    assert.equal(sql.prepare('SELECT * FROM PushDelivery').all().length, 2)
    sql.exec('UPDATE AdminUser SET ' + change)
    assert.equal(sql.prepare('SELECT * FROM PushDevice').all().length, 0)
    assert.equal(sql.prepare('SELECT * FROM PushDelivery').all().length, 0)
  })
}
