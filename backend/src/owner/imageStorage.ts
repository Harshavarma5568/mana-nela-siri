import { createHash, createHmac, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
export const directory = fileURLToPath(new URL('product-uploads/', root))
export const maxBytes = 5 * 1024 * 1024
export class InvalidImage extends Error {}
export function optimize(data: Buffer, mime: string) {
  return new Promise<Buffer>((resolve, reject) => {
    if (
      !Buffer.isBuffer(data) ||
      !data.length ||
      data.length > maxBytes ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(mime)
    )
      return reject(new InvalidImage())
    const child = execFile(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-I', fileURLToPath(new URL('images.py', root)), mime],
      {
        encoding: 'buffer',
        windowsHide: true,
        timeout: 20000,
        maxBuffer: 32 * 1024 * 1024,
      },
      (err, result) => {
        if (err)
          return reject(
            err.code === 2
              ? new InvalidImage()
              : new Error('Encoder unavailable'),
          )
        resolve(result)
      },
    )
    child.stdin?.on('error', () => {}).end(data)
  })
}
export const newKey = () => randomUUID() + '.webp'
const hash = (data: Buffer | string) =>
  createHash('sha256').update(data).digest('hex')
const mac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data).digest()

export function storage(
  config: NodeJS.ProcessEnv = process.env,
  request = fetch,
  folder = directory,
) {
  const provider = config.IMAGE_STORAGE_PROVIDER
  const local = provider === 'local' && config.NODE_ENV !== 'production'
  const {
    R2_ACCOUNT_ID: account,
    R2_ACCESS_KEY_ID: access,
    R2_SECRET_ACCESS_KEY: secret,
    R2_BUCKET_NAME: bucket,
    R2_PUBLIC_BASE_URL: base,
  } = config
  if (
    !local &&
    (provider !== 'r2' ||
      !account ||
      !/^[a-f0-9]{32}$/.test(account) ||
      !access ||
      !secret ||
      !bucket ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
      !base ||
      !/^https:\/\/[a-z0-9.-]+$/i.test(base))
  )
    throw Error('Image storage unavailable')
  const url = (key: string) =>
    (local ? '/product-uploads' : base + '/products') + '/' + key
  async function perform(key: string, body?: Buffer) {
    if (!/^[a-f0-9-]{36}\.webp$/.test(key)) throw Error('Invalid key')
    if (local) {
      const path = folder + '/' + key
      if (!body) return rm(path, { force: true })
      await mkdir(folder, { recursive: true })
      return writeFile(path, body, { flag: 'wx' })
    }
    // R2 S3 path-style requests, Signature V4, region auto. Only UUID filenames enter the path.
    const method = body ? 'PUT' : 'DELETE'
    const host = account + '.r2.cloudflarestorage.com'
    const path = '/' + bucket + '/products/' + key
    const stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    const date = stamp.slice(0, 8)
    const digest = hash(body ?? '')
    const signed = 'host;x-amz-content-sha256;x-amz-date'
    const canonical = [
      method,
      path,
      '',
      'host:' +
        host +
        '\nx-amz-content-sha256:' +
        digest +
        '\nx-amz-date:' +
        stamp +
        '\n',
      signed,
      digest,
    ].join('\n')
    const scope = date + '/auto/s3/aws4_request'
    const signing = mac(
      mac(mac(mac('AWS4' + secret, date), 'auto'), 's3'),
      'aws4_request',
    )
    const signature = mac(
      signing,
      ['AWS4-HMAC-SHA256', stamp, scope, hash(canonical)].join('\n'),
    ).toString('hex')
    const response = await request('https://' + host + path, {
      method,
      body: body ? new Uint8Array(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        'Content-Type': 'image/webp',
        'x-amz-content-sha256': digest,
        'x-amz-date': stamp,
        Authorization:
          'AWS4-HMAC-SHA256 Credential=' +
          access +
          '/' +
          scope +
          ', SignedHeaders=' +
          signed +
          ', Signature=' +
          signature,
      },
    })
    await response.body?.cancel()
    if (!response.ok) throw Error('Storage request failed')
  }
  return {
    url,
    put: (key: string, data: Buffer) => perform(key, data),
    remove: (key: string) => perform(key),
  }
}
