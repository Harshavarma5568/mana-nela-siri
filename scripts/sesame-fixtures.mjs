import assert from 'node:assert/strict'
import { sesame } from './catalogue-acceptance.mjs'

// Reuse the integration catalogue's synthetic 1L parcel. Never use this
// fixture for a commercial shipment or replenish it after a sale.
const parcel = {
  packedWeightGrams: 1100,
  unitLengthMm: 90,
  unitWidthMm: 90,
  unitHeightMm: 280,
}
const marker = 'Integration fixture only'

export function fixtureCommands(snapshot) {
  const commands = []
  for (const [slug, name, prefix] of sesame) {
    const product = snapshot.products.find(p => p.slug === slug)
    const id = 'oil-' + slug.replace(/-oil$/, '')
    assert(product?.id === id && product.name === name)
    assert(
      snapshot.categories.some(
        c => c.id === product.categoryId && c.visible && !c.archived,
      ),
    )
    const litres = snapshot.inventory.rows.filter(
      v => v.productId === id && v.capacityMl === 1000,
    )
    assert.equal(litres.length, 1)
    const [v] = litres
    assert(
      v.id === id + '-1l' &&
        v.sku === prefix + '-1L' &&
        v.pricePaise === 85000 &&
        v.packLabel === '1L',
    )
    if (product.status === 'Published') {
      assert(v.active && v.packedWeightGrams > 0 && v.available > 0)
      continue
    }
    // Only complete untouched Phase 5 drafts or resume our own interrupted run.
    assert(product.status === 'Draft' && product.variantIds.length === 1)
    const description =
      marker +
      '. ' +
      name +
      ' — test stock and parcel measurements. Brand logo placeholder. Not for fulfilment.'
    if (
      !product.description &&
      !product.images.length &&
      !product.seoTitle &&
      !product.seoDescription
    ) {
      commands.push({
        kind: 'product',
        id,
        value: {
          name,
          slug,
          description,
          categoryId: product.categoryId,
          seoTitle: name,
          seoDescription: description,
          images: [
            {
              id: id + '-fixture',
              imageUrl: '/optimized/logo.webp',
              altText: marker + ' — Mana Nela Siri logo for ' + name,
              sortOrder: 0,
            },
          ],
        },
      })
    } else {
      assert(
        product.description === description &&
          product.images[0]?.id === id + '-fixture',
      )
    }
    if (!v.active) {
      assert(Object.keys(parcel).every(k => v[k] === null) && v.physical === 0)
      commands.push({
        kind: 'variant',
        id: v.id,
        productId: id,
        value: {
          sku: v.sku,
          packLabel: v.packLabel,
          capacityMl: 1000,
          pricePaise: v.pricePaise,
          threshold: v.threshold,
          active: true,
          ...parcel,
        },
      })
    } else assert(Object.entries(parcel).every(([k, value]) => v[k] === value))
    assert(v.reserved === 0)
    if (v.physical === 0)
      commands.push({
        kind: 'adjust',
        variantId: v.id,
        key: 'fixture-' + id + '-opening',
        operation: 'Add',
        units: 2,
        reason: marker + ' — two test units for catalogue verification',
      })
    commands.push({ kind: 'status', id, action: 'Publish' })
  }
  return commands
}
