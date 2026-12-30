import { prisma } from '../config/prisma.js'
import { deliver, type Device, type vapid } from './webPush.js'

type Job = { notice: string; device: string; attempts: number }
type Config = NonNullable<ReturnType<typeof vapid>>
const maxAttempts = 5
export function outcome(status: number, attempt: number) {
  if (status === 404 || status === 410) return 'expired'
  if (status >= 200 && status < 300) return 'accepted'
  if (
    attempt < maxAttempts &&
    (!status || status === 408 || status === 429 || status >= 500)
  )
    return 'retry'
  return 'failed'
}

export async function processJob(
  job: Job,
  config: Config,
  db = prisma,
  send = deliver,
) {
  const { notice, device, attempts } = job
  // Check both authorization and capture reconciliation immediately before each send.
  const [target] = await db.$queryRaw<(Device & { orderNumber: string })[]>`
    SELECT d.endpoint,d.auth,d.p256dh,o."orderNumber"
    FROM "PushDelivery" q JOIN "PushDevice" d ON d.id=q.device
    JOIN "AdminUser" u ON u.id=d."adminId"
    JOIN "NotificationLog" n ON n.id=q.notice
    JOIN "VerifiedPaidAllocation" a ON a.id=n."allocationId" AND a."orderId"=n."orderId"
    JOIN "Order" o ON o.id=a."orderId"
    WHERE q.notice=${notice} AND q.device=${device} AND q.attempts=${attempts}
      AND q.due>clock_timestamp() AND u."isActive" AND u.role='OWNER'`
  let result = 'blocked'
  if (target) {
    const { orderNumber, ...subscription } = target
    const status = await send(config, subscription, orderNumber).catch(() => 0)
    result = outcome(status, attempts)
    if (result === 'expired') {
      await db.$executeRaw`DELETE FROM "PushDevice" WHERE id=${device}`
      return
    }
  }
  const due =
    result === 'retry'
      ? new Date(Date.now() + 30000 * 2 ** (attempts - 1))
      : null
  await db.$executeRaw`UPDATE "PushDelivery" SET due=${due}, outcome=${result}
    WHERE notice=${notice} AND device=${device} AND attempts=${attempts}`
}

export async function pushBatch(config: Config, signal: AbortSignal) {
  // A crashed final attempt has unknown provider acceptance. Never replay beyond the cap.
  await prisma.$executeRaw`UPDATE "PushDelivery" SET due=NULL,outcome='unknown'
    WHERE attempts>=${maxAttempts} AND due<=clock_timestamp()`
  for (let i = 0; i < 20 && !signal.aborted; i++) {
    const [job] = await prisma.$queryRaw<Job[]>`
      WITH candidate AS (SELECT notice,device FROM "PushDelivery"
        WHERE due<=clock_timestamp() AND attempts<${maxAttempts}
        ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE "PushDelivery" q SET due=clock_timestamp()+interval '60 seconds', attempts=attempts+1
      FROM candidate c WHERE q.notice=c.notice AND q.device=c.device
      RETURNING q.notice,q.device,q.attempts`
    if (!job) break
    await processJob(job, config)
  }
}
