import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  storage,
  newKey,
  optimize,
  maxBytes,
  InvalidImage,
} from './imageStorage.js'

function fixture(format: string, width = 120) {
  return execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-I',
    '-c',
    `from PIL import Image;import sys;Image.new("RGB",(${width},60)).save(sys.stdout.buffer,"${format}")`,
  ])
}
test('rejects mismatches, broken files, excessive dimensions and size', async () => {
  for (const data of [
    fixture('JPEG'),
    fixture('PNG').subarray(0, 40),
    fixture('PNG', 8193),
    Buffer.alloc(maxBytes + 1),
  ])
    await assert.rejects(optimize(data, 'image/png'), InvalidImage)
})
test('encodes each supported format preserving proportions and stores local WebP', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mns-image-'))
  const local = storage({ IMAGE_STORAGE_PROVIDER: 'local' }, fetch, folder)
  for (const type of ['PNG', 'JPEG', 'WEBP']) {
    const data = await optimize(fixture(type), 'image/' + type.toLowerCase())
    assert.equal(data.toString('ascii', 8, 12), 'WEBP')
    assert.equal(data.readUInt16LE(26), 120)
    assert.equal(data.readUInt16LE(28), 60)
    const key = newKey()
    await local.put(key, data)
    assert.deepEqual(await readFile(join(folder, key)), data)
    await local.remove(key)
  }
  await rmdir(folder)
})
test('signed R2 PUT and DELETE propagate storage failures without local fallback', async () => {
  assert.throws(() =>
    storage({ IMAGE_STORAGE_PROVIDER: 'local', NODE_ENV: 'production' }),
  )
  const key = newKey()
  const methods: string[] = []
  const r2 = storage(
    {
      IMAGE_STORAGE_PROVIDER: 'r2',
      R2_ACCOUNT_ID: '0'.repeat(32),
      R2_BUCKET_NAME: 'fixture',
      R2_PUBLIC_BASE_URL: 'https://images.example.org',
      R2_ACCESS_KEY_ID: 'test',
      R2_SECRET_ACCESS_KEY: 'test',
    },
    async (url, options) => {
      assert.ok(String(url).endsWith('/fixture/products/' + key))
      assert.match(
        new Headers(options?.headers).get('authorization') ?? '',
        /auto\/s3\/aws4_request/,
      )
      methods.push(options!.method!)
      return new Response(null, {
        status: options?.method === 'PUT' ? 503 : 204,
      })
    },
  )
  assert.equal(r2.url(key), 'https://images.example.org/products/' + key)
  await assert.rejects(
    r2.put(key, Buffer.from('test')),
    /Storage request failed/,
  )
  await r2.remove(key)
  assert.deepEqual(methods, ['PUT', 'DELETE'])
})
