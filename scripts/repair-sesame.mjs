import { strict as assert } from 'node:assert'
import { chromium } from '../node_modules/.mns-browser/node_modules/playwright-core/index.mjs'
import {
  checkPublicCatalogue,
  expectedOils,
  sesame,
} from './catalogue-acceptance.mjs'
import { imageCommands, prepareImages } from './sesame-images.mjs'
import { fixtureCommands } from './sesame-fixtures.mjs'

export async function repairSesame({
  client,
  api,
  site,
  credentials,
  imagesFolder,
}) {
  assert(api === 'http://127.0.0.1:4005' && site === 'http://127.0.0.1:5175')
  const root = site + '/mana-nela-siri/'
  const products = () =>
    client.product.findMany({
      orderBy: { id: 'asc' },
      include: {
        category: true,
        images: { orderBy: { id: 'asc' } },
        variants: { orderBy: { id: 'asc' } },
      },
    })
  const before = await products()
  const protectedRows = rows =>
    rows.filter(p => !sesame.some(([slug]) => p.slug === slug))
  assert(
    before.some(
      p => p.id === 'oil-sesame' && !p.isActive && p.status === 'Unpublished',
    ),
  )
  assert(before.some(p => p.id === 'oil-coconut' && p.isActive))
  const browser = await chromium.launch({
    channel: 'msedge',
    env: Object.fromEntries(
      ['SystemRoot', 'TEMP', 'TMP', 'PATH', 'LOCALAPPDATA', 'USERPROFILE'].map(
        k => [k, process.env[k]],
      ),
    ),
  })
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  let csrf
  async function owner(path, body) {
    const response = await context.request.fetch(api + '/api/admin/' + path, {
      headers: {
        Origin: site,
        ...(body ? { 'X-Admin-CSRF': csrf ?? 'login' } : {}),
      },
      method: body ? 'POST' : 'GET',
      data: body,
      maxRedirects: 0,
      timeout: 15000,
    })
    assert.equal(
      response.status(),
      200,
      'Owner API ' + path + ' HTTP ' + response.status(),
    )
    return response.json()
  }
  async function get(path) {
    const response = await fetch(api + '/api/' + path, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  try {
    const list = await get('products')
    console.log('Public before repair:', list.data.map(p => p.name).join(', '))
    const session = await owner('login', credentials)
    assert(
      session.status === 'active' &&
        session.role === 'owner' &&
        session.csrfToken,
    )
    csrf = session.csrfToken
    let snapshot = (await owner('catalogue')).data
    for (const [slug] of sesame) {
      const p = before.find(row => row.slug === slug)
      const v = p?.variants.find(row => row.capacityMl === 1000)
      assert(v && p.category.visible && !p.category.archived)
      const remote = (await owner('products/' + p.id)).data
      assert(
        remote.status === p.status &&
          remote.categoryId === p.categoryId &&
          remote.catalogueVersion === p.catalogueVersion,
      )
      assert(
        remote.variants.some(
          row =>
            row.id === v.id &&
            row.sku === v.sku &&
            row.pricePaise === v.pricePaise,
        ),
      )
      console.log(
        'Before:',
        p.name,
        p.status,
        p.category.name,
        v.sku,
        v.pricePaise,
        'paise, active:',
        v.isActive,
        'stock:',
        v.stockQuantity,
        'weight:',
        v.unitShippingWeightGrams,
        'images:',
        p.images.length,
        'description:',
        !!p.description,
      )
    }
    const assets = imagesFolder
      ? await prepareImages(context, imagesFolder)
      : []
    const commands = imagesFolder
      ? imageCommands(snapshot, assets)
      : fixtureCommands(snapshot)
    async function verifyImage(img, asset) {
      await img.scrollIntoViewIfNeeded()
      await img.evaluate(el => el.decode())
      const info = await img.evaluate(el => [
        el.currentSrc,
        el.naturalWidth,
        el.naturalHeight,
      ])
      assert.deepEqual(info, [root + asset.imageUrl.slice(1), 900, 1350])
    }
    for (const asset of assets) {
      const test = await context.newPage()
      await test.goto(root + asset.imageUrl.slice(1))
      await verifyImage(test.locator('img'), asset)
      await test.close()
    }
    for (const command of commands) {
      console.log(
        'Applying integration fixture:',
        command.kind,
        command.id ?? command.variantId,
      )
      const revision = snapshot.revision
      snapshot = (await owner('catalogue', { revision, command })).data
      assert.equal(snapshot.revision, revision + 1)
    }
    assert.equal(
      (imagesFolder
        ? imageCommands(snapshot, assets)
        : fixtureCommands(snapshot)
      ).length,
      0,
    )
    const after = await products()
    assert.deepEqual(protectedRows(after), protectedRows(before))
    const published = await checkPublicCatalogue(get)
    for (const asset of assets) {
      const original = before.find(p => p.slug === asset.slug)
      const current = after.find(p => p.id === original.id)
      assert.deepEqual(current.variants, original.variants)
      for (const key of ['isActive', 'status', 'name', 'slug', 'categoryId'])
        assert.equal(current[key], original[key])
      const remote = (await owner('products/' + original.id)).data
      assert.equal(remote.images[0].imageUrl, asset.imageUrl)
      assert.equal(
        published.find(p => p.id === original.id).images[0].imageUrl,
        asset.imageUrl,
      )
    }
    for (const [name] of expectedOils) {
      const p = after.find(row => row.name === name)
      assert(
        p?.status === 'Published' &&
          p.isActive &&
          p.category.visible &&
          !p.category.archived,
      )
      assert(published.some(row => row.id === p.id && row.name === name))
      console.log(name, p.status, 'public list and detail HTTP 200')
    }
    for (const [slug] of sesame) {
      const p = after.find(row => row.slug === slug)
      const remote = (await owner('products/' + p.id)).data
      const v = remote.variants.find(row => row.capacityMl === 1000)
      assert(
        remote.status === 'Published' &&
          remote.isActive &&
          v.isActive &&
          v.stockQuantity > 0 &&
          v.pricePaise === 85000,
      )
      assert(
        [
          v.unitShippingWeightGrams,
          v.unitLengthMm,
          v.unitWidthMm,
          v.unitHeightMm,
        ].every(n => n > 0),
      )
      console.log(
        'Owner detail HTTP 200:',
        remote.name,
        v.sku,
        v.pricePaise,
        'paise, stock:',
        v.stockQuantity,
      )
    }
    const page = await context.newPage()
    const failures = []
    page.on('pageerror', () => failures.push('page'))
    page.on('response', r => {
      if (r.status() >= 400) failures.push(r.status())
    })
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      return [site, api].includes(url.origin) &&
        ['GET', 'OPTIONS'].includes(route.request().method())
        ? route.continue()
        : route.abort()
    })
    for (const suffix of ['', '?shop']) {
      await page.goto(root + suffix)
      for (const asset of assets) {
        await verifyImage(
          page
            .locator('.product-grid button')
            .filter({ hasText: asset.name })
            .locator('img'),
          asset,
        )
      }
      for (const [name] of expectedOils) {
        await page
          .locator('.product-grid')
          .getByText(name, { exact: true })
          .waitFor()
        assert.equal(
          await page
            .locator('.product-grid button')
            .filter({ hasText: name })
            .count(),
          1,
        )
      }
    }
    for (const [slug, name] of sesame) {
      await page.goto(root + '?product=' + slug)
      await page.getByRole('heading', { name, exact: true }).waitFor()
      assert.equal(
        await page.locator('.detail-copy select').inputValue(),
        published
          .find(p => p.slug === slug)
          .variants.find(v => v.packLabel === '1L').id,
      )
      assert.equal(
        await page.locator('.detail-fact strong').innerText(),
        '₹850',
      )
      await page.getByText('In stock', { exact: true }).waitFor()
      await page
        .locator('.gallery-image-stage img')
        .first()
        .evaluate(img => img.decode())
      if (imagesFolder) {
        await verifyImage(
          page.locator('.gallery-image-stage img'),
          assets.find(a => a.slug === slug),
        )
        await page.locator('.mns-buy-row button').click()
        await page.getByText('Added to your bag.', { exact: true }).waitFor()
      }
      console.log('Storefront verified:', name, '1L ₹850')
    }
    if (imagesFolder) {
      await page.goto(root + '?bag')
      for (const asset of assets)
        await verifyImage(
          page
            .getByRole('group', { name: asset.name, exact: true })
            .locator('img'),
          asset,
        )
    }
    await page.goto(root + 'admin')
    await page
      .locator('#owner-nav')
      .getByRole('button', { name: 'Products', exact: true })
      .click()
    for (const [, name] of sesame) {
      const actions = page.getByRole('group', { name, exact: true })
      await actions.getByRole('button', { name: 'Edit', exact: true }).waitFor()
      await actions
        .getByRole('button', { name: 'Unpublish', exact: true })
        .waitFor()
    }
    for (const asset of assets)
      await verifyImage(
        page.locator('.cm-name').filter({ hasText: asset.name }).locator('img'),
        asset,
      )
    console.log('Independent owner edit and publication controls verified.')
    assert.equal(failures.length, 0)
  } finally {
    try {
      if (csrf) await owner('logout', {})
    } finally {
      await browser.close()
    }
  }
}
