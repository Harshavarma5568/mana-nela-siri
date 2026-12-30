import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'
import { sesame } from './catalogue-acceptance.mjs'

const stems = {
  'MNS-BSES-1L': 'mana-nela-siri-SesameOil',
  'MNS-WSES-1L': 'mana-nela-siri-WhiteSesameOil',
}

export async function findSources(folder) {
  const files = await readdir(folder, { withFileTypes: true })
  return Promise.all(
    sesame.map(async ([slug, name, prefix]) => {
      const sku = prefix + '-1L'
      const matches = files.filter(
        f =>
          f.isFile() &&
          parse(f.name).name === stems[sku] &&
          /\.(png|webp|jpe?g)$/i.test(f.name),
      )
      if (matches.length !== 1)
        throw Error('Expected exactly one image for ' + stems[sku])
      const source = join(folder, matches[0].name)
      const bytes = await readFile(source)
      const hash = createHash('sha256').update(bytes).digest('hex')
      return { slug, name, sku, source, bytes, hash }
    }),
  )
}

export async function prepareImages(context, folder) {
  const sources = await findSources(folder)
  assert.notEqual(sources[0].hash, sources[1].hash)
  const page = await context.newPage()
  try {
    for (const item of sources) {
      // Reuse the reviewed 900 x 1350 derivative for the original SesameOil PNG.
      if (
        item.sku === 'MNS-BSES-1L' &&
        item.hash ===
          'f0f35d7079890a7a8ccbf4bea92c2fdc0d6abaac160f94bcc264348b25e5b8ec'
      ) {
        item.imageUrl = '/optimized/sesame-oil.webp'
      } else {
        const encoded = await page.evaluate(async base64 => {
          const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
          const image = await createImageBitmap(new Blob([bytes]))
          const canvas = document.createElement('canvas')
          canvas.width = 900
          canvas.height = 1350
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, 900, 1350)
          const scale = Math.min(900 / image.width, 1350 / image.height)
          const width = image.width * scale,
            height = image.height * scale
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(
            image,
            (900 - width) / 2,
            (1350 - height) / 2,
            width,
            height,
          )
          image.close()
          return canvas.toDataURL('image/webp', 0.94)
        }, item.bytes.toString('base64'))
        assert(encoded.startsWith('data:image/webp;base64,'))
        const output = Buffer.from(encoded.split(',')[1], 'base64')
        const suffix = createHash('sha256')
          .update(output)
          .digest('hex')
          .slice(0, 16)
        item.imageUrl = '/optimized/' + item.slug + '-demo-' + suffix + '.webp'
        const path = resolve('../public', item.imageUrl.slice(1))
        try {
          await writeFile(path, output, { flag: 'wx' })
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
          assert((await readFile(path)).equals(output))
        }
      }
      console.log(item.sku, item.source, '→', item.imageUrl)
    }
    return sources
  } finally {
    await page.close()
  }
}

export function imageCommands(snapshot, assets) {
  return assets.flatMap(({ slug, name, sku, imageUrl }) => {
    const p = snapshot.products.find(product => product.slug === slug)
    const v = snapshot.inventory.rows.find(row => row.sku === sku)
    assert(
      p && p.name === name && v?.productId === p.id && v.capacityMl === 1000,
    )
    const [primary, ...others] = p.images
    assert(primary && primary.id === p.id + '-fixture')
    if (primary.imageUrl === imageUrl) return []
    assert(primary.imageUrl === '/optimized/logo.webp' || primary.imageUrl.startsWith('/optimized/' + slug + '-demo-'))
    const update = text =>
      text.replace(
        'Brand logo placeholder.',
        'Demo bottle image pending approval of tin photography.',
      )
    return [
      {
        kind: 'product',
        id: p.id,
        value: {
          name,
          slug,
          categoryId: p.categoryId,
          description: update(p.description),
          seoTitle: p.seoTitle,
          seoDescription: update(p.seoDescription),
          images: [
            {
              ...primary,
              imageUrl,
              altText:
                name + ' — demo 1L bottle, tin photograph pending approval',
            },
            ...others,
          ],
        },
      },
    ]
  })
}
