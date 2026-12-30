import { randomUUID } from 'node:crypto'
import { Router, type Request } from 'express'
import { z } from 'zod'
import { prisma } from '../config/prisma.js'
import { deviceSchema, vapid } from '../notifications/webPush.js'
import type { Policy } from './security.js'

const registration = deviceSchema.extend({
  label: z.string().trim().min(1).max(48),
})
const revoke = z.strictObject({ revoke: z.string().uuid() })
export const deviceCookie = (policy: Policy) => policy.cookie + '-push'

// This opaque marker selects a registration for logout. It never grants access.
export function currentDevice(req: Request, policy: Policy) {
  const prefix = deviceCookie(policy) + '='
  const values = req
    .get('cookie')
    ?.split(';')
    .map(part => part.trim())
    .filter(part => part.startsWith(prefix))
  if (values?.length !== 1) return
  return z.string().uuid().safeParse(values[0].slice(prefix.length)).data
}

export const push = Router()
push.get('/', async (_req, res) => {
  const devices = await prisma.$queryRaw<
    { id: string; label: string; createdAt: Date }[]
  >`
    SELECT id,label,"createdAt" FROM "PushDevice" WHERE "adminId"=${res.locals.owner.ownerId}
    ORDER BY "createdAt" DESC,id`
  res.json({
    publicKey: vapid()?.publicKey,
    devices: devices.map(device => ({
      ...device,
      current: device.id === res.locals.deviceId,
    })),
  })
})
push.post('/', async (req, res) => {
  const owner: string = res.locals.owner.ownerId
  const removal = revoke.safeParse(req.body)
  if (removal.success) {
    await prisma.$executeRaw`DELETE FROM "PushDevice" WHERE id=${removal.data.revoke} AND "adminId"=${owner}`
    if (removal.data.revoke === res.locals.deviceId) res.locals.setDevice(null)
    return void res.json({ revoked: true })
  }
  const input = registration.safeParse(req.body)
  if (!input.success || !vapid())
    return void res.status(400).json({ error: 'PUSH_UNAVAILABLE' })
  const { endpoint, p256dh, auth, label } = input.data
  const current: string = res.locals.deviceId ?? ''
  const id = await prisma.$transaction(async tx => {
    // Serialize enrollment against password changes and logout.
    const [active] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT u.id FROM "AdminSession" s JOIN "AdminUser" u ON u.id=s."adminId"
      WHERE s."tokenHash"=${res.locals.sessionHash} AND u.id=${owner} AND u."isActive" AND u.role='OWNER'
      AND LEAST(s."idleExpiresAt",s."expiresAt")>clock_timestamp() FOR UPDATE OF u,s`
    if (!active) throw Error('Inactive session')
    // Keep pending deliveries on repeat enrollment, discard them on key rotation.
    await tx.$executeRaw`DELETE FROM "PushDevice" WHERE "adminId"=${owner} AND (id=${current} OR endpoint=${endpoint})
      AND (endpoint,p256dh,auth) IS DISTINCT FROM (${endpoint},${p256dh},${auth})`
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`INSERT INTO "PushDevice"(id,"adminId",label,endpoint,p256dh,auth)
      VALUES (${randomUUID()},${owner},${label},${endpoint},${p256dh},${auth})
      ON CONFLICT (endpoint) DO UPDATE SET label=EXCLUDED.label
      WHERE "PushDevice"."adminId"=EXCLUDED."adminId" RETURNING id`
    if (!row) throw Error('Device conflict')
    return row.id
  })
  res.locals.setDevice(id)
  res.json({ enabled: true })
})
