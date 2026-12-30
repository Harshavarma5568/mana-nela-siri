import {
  createCipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  ECDH,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto'
import { z } from 'zod'

const encode = (data: Buffer) => data.toString('base64url')
const decode = (data: string) => Buffer.from(data, 'base64url')
function point(value: string) {
  try {
    return (
      encode(ECDH.convertKey(decode(value), 'prime256v1') as Buffer) === value
    )
  } catch {
    return false
  }
}

// Only provider capability URLs. Reject ports, credentials and URL normalization.
const providers = [
  /^https:\/\/fcm\.googleapis\.com\/(?:fcm|wp)\/send\/[\w:-]+$/,
  /^https:\/\/updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/[\w-]+$/,
  /^https:\/\/web\.push\.apple\.com\/[\w-]+$/,
  /^https:\/\/(?:[a-z0-9-]+\.)?notify\.windows\.com\/(?:w\/)?\?token=[\w%+=/-]+$/,
]
export const deviceSchema = z.strictObject({
  endpoint: z
    .string()
    .max(1800)
    .refine(url => providers.some(pattern => pattern.test(url))),
  auth: z
    .string()
    .length(22)
    .refine(s => encode(decode(s)) === s),
  p256dh: z.string().length(87).refine(point),
})
export type Device = z.infer<typeof deviceSchema>

export function vapid(env = process.env) {
  const d = env.PUSH_PRIVATE_KEY
  if (!d) return null
  const sub = env.PUSH_CONTACT
  if (
    !sub ||
    !/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sub) ||
    !/^[\w-]{43}$/.test(d)
  )
    throw Error('Invalid push configuration')
  const pair = createECDH('prime256v1')
  pair.setPrivateKey(decode(d))
  const key = pair.getPublicKey()
  const privateKey = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d,
      x: encode(key.subarray(1, 33)),
      y: encode(key.subarray(33)),
    },
  })
  return { privateKey, publicKey: encode(key), sub }
}

// RFC 8291, single aes128gcm record with a fresh ephemeral key per send.
function encrypt(device: Device, notice: string) {
  const pair = createECDH('prime256v1')
  const pub = pair.generateKeys()
  const client = decode(device.p256dh)
  const salt = randomBytes(16)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), client, pub])
  const ikm = Buffer.from(
    hkdfSync(
      'sha256',
      pair.computeSecret(client),
      decode(device.auth),
      info,
      32,
    ),
  )
  const derive = (name: string, length: number) =>
    Buffer.from(
      hkdfSync('sha256', ikm, salt, 'Content-Encoding: ' + name + '\0', length),
    )
  const cipher = createCipheriv(
    'aes-128-gcm',
    derive('aes128gcm', 16),
    derive('nonce', 12),
  )
  return Buffer.concat([
    salt,
    Buffer.from([0, 0, 16, 0, 65]),
    pub,
    cipher.update(notice + '\x02'),
    cipher.final(),
    cipher.getAuthTag(),
  ])
}

export async function deliver(
  config: NonNullable<ReturnType<typeof vapid>>,
  device: Device,
  notice: string,
  transport = fetch,
) {
  if (!deviceSchema.safeParse(device).success) return 410
  const jwt = (value: object) => encode(Buffer.from(JSON.stringify(value)))
  const claims =
    jwt({ typ: 'JWT', alg: 'ES256' }) +
    '.' +
    jwt({
      aud: new URL(device.endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: config.sub,
    })
  const signature = sign('sha256', Buffer.from(claims), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  const response = await transport(device.endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization:
        'vapid t=' +
        claims +
        '.' +
        encode(signature) +
        ', k=' +
        config.publicKey,
      TTL: '300',
      Topic: encode(createHash('sha256').update(notice).digest()).slice(0, 32),
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
    },
    body: new Uint8Array(encrypt(device, notice)),
  })
  await response.body?.cancel().catch(() => {})
  return response.status
}
