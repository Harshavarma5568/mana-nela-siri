import { raw, Router, type ErrorRequestHandler } from 'express'
import { prisma } from '../config/prisma.js'
import {
  storage,
  InvalidImage,
  maxBytes,
  newKey,
  optimize,
} from './imageStorage.js'

export const uploads = Router()
export const expiry = () => new Date(Date.now() + 86400000)
let encoding = false
uploads.post(
  '/images',
  raw({ limit: maxBytes, type: 'image/*', inflate: false }),
  async (req, res) => {
    if (encoding) return void res.status(429).json({ error: 'BUSY' })
    let bytes: Buffer
    encoding = true
    try {
      bytes = await optimize(req.body, req.get('Content-Type') ?? '')
    } finally {
      encoding = false
    }
    const adapter = storage()
    const key = newKey()
    const url = adapter.url(key)
    // Record before PUT so a lost response or a crashed process leaves a retryable cleanup job.
    await prisma.imageUpload.create({ data: { key, url, expires: expiry() } })
    await adapter.put(key, bytes)
    await prisma.imageUpload.update({ where: { url }, data: { ready: true } })
    res.status(201).json({ imageUrl: url })
  },
)
uploads.use(((err, _req, res, _next) => {
  res
    .status(
      err instanceof InvalidImage
        ? 422
        : err.type === 'entity.too.large'
          ? 413
          : 503,
    )
    .json({ error: 'UPLOAD_FAILED' })
}) satisfies ErrorRequestHandler)

// Saving locks the same row before creating references. Only this adapter's
// registered objects qualify. Failed deletions remain queued for retry.
export async function cleanUploads(adapter = storage()) {
  const rows = await prisma.imageUpload.findMany({
    where: {
      expires: { lte: new Date() },
      url: { startsWith: adapter.url('') },
    },
    take: 100,
    orderBy: { expires: 'asc' },
  })
  for (const { url, key } of rows) {
    if (adapter.url(key) !== url) continue
    // Commit the claim before external I/O. A failed DELETE or database
    // acknowledgement leaves an unattachable row for idempotent retry.
    const claimed = await prisma.$transaction(async tx => {
      const lock = await tx.imageUpload.updateMany({
        where: { url, expires: { lte: new Date() } },
        data: { ready: false, expires: new Date(Date.now() + 3600000) },
      })
      if (!lock.count) return false
      if (!(await tx.productImage.count({ where: { imageUrl: url } })))
        return true
      await tx.imageUpload.update({
        where: { url },
        data: { ready: true, expires: null },
      })
      return false
    })
    if (!claimed) continue
    await adapter.remove(key)
    await prisma.imageUpload.deleteMany({ where: { url, ready: false } })
  }
}
