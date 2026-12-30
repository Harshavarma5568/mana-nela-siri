import { expectedOils } from './catalogue-acceptance.mjs'
import { strict as assert } from 'node:assert'
import { chromium } from '../node_modules/.mns-browser/node_modules/playwright-core/index.mjs'
import { feePaise } from '../backend/dist/managed/services/shipping-policy.js'

export async function accept({ site, api, policy, client, credentials }) {
  const root = site + '/mana-nela-siri/'
  const env = process.env
  const browser = await chromium.launch({
    channel: 'msedge',
    env: {
      SystemRoot: env.SystemRoot,
      TEMP: env.TEMP,
      TMP: env.TMP,
      PATH: env.PATH,
      LOCALAPPDATA: env.LOCALAPPDATA,
      USERPROFILE: env.USERPROFILE,
    },
  })
  try {
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(12000)
    const button = name => page.getByRole('button', { name, exact: true })
    const errors = []
    let interruptReview = false
    page.on('pageerror', () => errors.push('page'))
    page.on('console', m => {
      if (interruptReview && m.text().includes('ERR_FAILED')) return
      if (m.type() === 'error' && !m.text().includes('401 (Unauthorized)'))
        errors.push('console')
    })
    page.on('requestfailed', r => {
      if (interruptReview && r.url() === api + '/api/checkout/review') return
      if (!r.failure()?.errorText.includes('ABORTED')) errors.push('transport')
    })
    page.on('response', r => {
      if (
        r.status() >= 400 &&
        !(r.status() === 401 && r.url() === api + '/api/admin/session')
      )
        errors.push('HTTP ' + r.status())
    })
    await page.route('**/*', route => {
      const u = new URL(route.request().url())
      if (interruptReview && u.pathname === '/api/checkout/review')
        return route.abort('failed')
      if (
        ![site, api].includes(u.origin) ||
        (u.pathname.startsWith('/api/payments/') &&
          u.pathname !== '/api/payments/capabilities')
      )
        return route.abort()
      return route.continue()
    })
    async function fits() {
      await page.evaluate(() => document.fonts.ready)
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      )
    }
    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      console.log('Layout', width)
      await page.setViewportSize({ width, height: 900 })
      await page.goto(root)
      await page
        .getByAltText('Basava wearing a wooden yoke')
        .waitFor({ state: 'attached' })
      await fits()
      await button('My Orders').click()
      await page.getByRole('heading', { name: 'My Orders' }).waitFor()
      await fits()
      const ownerLogin = page.getByRole('link', { name: 'Owner login', exact: true })
      await ownerLogin.click()
      await button('Sign in').waitFor()
      await page.getByRole('link', { name: 'View website', exact: true }).waitFor()
      await fits()
    }
    {
      console.log('Homepage carousel: manual navigation, wrapping and autoplay')
      await page.goto(root)
      const carousel = page.getByRole('region', { name: 'Our oils carousel' })
      await carousel.waitFor()
      await carousel.scrollIntoViewIfNeeded()
      const first = await carousel.getAttribute('data-active-product')
      const names = new Set()
      const dots = carousel.getByRole('group', { name: 'Choose an oil' })
      const count = await dots.getByRole('button').count()
      assert(count >= 6)
      for (let i = 0; i < count; i++) {
        const active = carousel.locator('.mns-oil-current')
        assert.equal(await active.count(), 1)
        names.add(await active.locator('.mns-oil-name').textContent())
        await carousel.getByRole('button', { name: 'Next oil' }).click()
      }
      for (const [name] of expectedOils)
        assert(names.has(name.replace(/\s+\((?:Black|White) Nuvvula Oil\)$/, '')))
      assert.equal(await carousel.getAttribute('data-active-product'), first)
      await carousel.getByRole('button', { name: 'Previous oil' }).click()
      assert.notEqual(await carousel.getAttribute('data-active-product'), first)
      await fits()
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.reload()
      await carousel.scrollIntoViewIfNeeded()
      await page.mouse.move(0, 0)
      const before = await carousel.getAttribute('data-active-product')
      await page.waitForFunction(id =>
        document.querySelector('.mns-home-carousel')?.getAttribute('data-active-product') !== id,
        before,
      )
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto(root + 'admin')
      await button('Sign in').waitFor()
    }

    console.log('Guest privacy and payment capabilities')
    const denial = await page.request.post(api + '/api/orders/history', {
      data: { orderNumber: 'MNS-FIXTURE' },
      maxRedirects: 0,
    })
    assert.equal(denial.status(), 404)
    const capabilities = await (
      await page.request.get(api + '/api/payments/capabilities', {
        maxRedirects: 0,
      })
    ).json()
    for (const key of ['cod', 'emi', 'wallet', 'qr', 'link'])
      assert.equal(capabilities.data[key], false)

    console.log('Owner sign-in, persistence, sections and logout')
    await page.fill('input[name=email]', credentials.email)
    await page.fill('input[name=password]', credentials.password)
    await button('Sign in').click()
    await page.locator('#owner-nav').waitFor()
    const session = await page.context().newCDPSession(page)
    await session.send('Network.enable')
    await page.reload()
    const { include, index, eligible } =
      await import('../backend/dist/managed/owner/orders.js')
    const order = await client.order.findUnique({
      where: { orderNumber: credentials.paidOrder },
      include: { ...include, paymentAllocation: true },
    })
    assert(order && eligible(order))
    const audit = await client.auditLog.findMany({
      where: {
        entityType: 'Order',
        entityId: order.id,
        action: { startsWith: 'FULFILMENT_' },
      },
      select: { action: true, adminId: true, metadata: true },
    })
    for (const event of order.fulfilmentEvents) {
      assert(
        audit.some(
          a =>
            a.action === 'FULFILMENT_' + event.stage.toUpperCase() &&
            a.adminId === event.actor &&
            a.metadata?.revision === event.revision,
        ),
      )
    }
    const stage = index(order)
    assert(stage >= 0)
    const notices = await client.notificationLog.findMany({
      where: { allocationId: order.paymentAllocation.id },
      select: { id: true, orderId: true },
    })
    assert(notices.length === 1 && notices[0].orderId === order.id)
    const inbox = page.getByRole('region', { name: 'Paid order notifications' })
    const bell = inbox.getByRole('button', { name: /Notifications .*unread/ })
    await bell.click()
    await inbox.getByText('Live updates', { exact: true }).waitFor()
    await fits()
    const item = inbox
      .getByRole('article')
      .filter({ hasText: order.orderNumber })
    async function findNotice() {
      for (let i = 0; i < 100; i++) {
        await inbox.locator('article').first().waitFor()
        if (await item.count()) break
        await button('Older notifications').click()
      }
      assert.equal(await item.count(), 1)
    }
    await findNotice()
    await item.getByRole('button', { name: 'Order details' }).click()
    await item
      .getByText(order.items[0].productName, { exact: true })
      .first()
      .waitFor()
    await fits()
    let pushed = false
    session.on('Network.eventSourceMessageReceived', event => {
      if (event.eventName === 'read' && event.data === '{}') pushed = true
    })
    const original = await item
      .getByRole('button', { name: /Mark as/ })
      .innerText()
    const flipped =
      original === 'Mark as read' ? 'Mark as unread' : 'Mark as read'
    const count = Number((await bell.innerText()).match(/(\d+) unread/)[1])
    try {
      await item.getByRole('button', { name: original, exact: true }).click()
      await item.getByRole('button', { name: flipped, exact: true }).waitFor()
      assert.equal(
        Number((await bell.innerText()).match(/(\d+) unread/)[1]),
        count + (original === 'Mark as read' ? -1 : 1),
      )
      for (let i = 0; !pushed && i < 30; i++)
        await new Promise(resolve => setTimeout(resolve, 100))
      assert(pushed, 'Authenticated read update did not arrive over the stream')
      await session.detach()
      await page.reload()
      await bell.click()
      await findNotice()
      await item.getByRole('button', { name: flipped, exact: true }).waitFor()
    } finally {
      const restore = item.getByRole('button', { name: flipped, exact: true })
      if (await restore.isVisible()) {
        await restore.click()
        await item
          .getByRole('button', { name: original, exact: true })
          .waitFor()
      }
    }
    await button('Sound off').click()
    await button('Sound on').click()
    await bell.click()
    console.log(
      'Verified paid inbox, read persistence and existing lifecycle through',
      ['confirmation', 'packing', 'packed', 'dispatch', 'transit', 'delivery'][
        stage
      ],
    )
    if (stage < 5)
      console.log(
        'Later stages remain pending. No fulfilment events were written.',
      )
    const nav = page.locator('#owner-nav')
    for (const section of [
      'Dashboard',
      'Products',
      'Categories',
      'Inventory',
      'Orders',
      'Payments',
      'Reports',
      'Settings',
      'Audit',
      'Password',
    ]) {
      const tab = nav.getByRole('button', { name: section, exact: true })
      await tab.click()
      await page.waitForFunction(
        label =>
          document.querySelector('.oa-crumb')?.textContent?.includes(label),
        section,
      )
      assert.equal(await tab.getAttribute('aria-current'), 'page')
      await fits()
      if (section === 'Products' || section === 'Categories') {
        await button(section === 'Products' ? 'Add product' : 'Add category').click()
        const editor = page.getByRole('dialog')
        await editor.getByLabel('Name', { exact: true }).waitFor()
        assert.equal(await editor.locator('input[name=slug]').count(), 0)
        await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
        await editor.waitFor({ state: 'hidden' })
      }
    }
    const website = nav.getByRole('link', { name: 'View website', exact: true })
    assert.equal(new URL(await website.getAttribute('href'), site).href, root)
    console.log('Owner access links and simplified catalogue forms verified.')
    // Disable only the stream in this test page. Require a second automatic GET.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'EventSource', {
        value: undefined,
        configurable: true,
      })
    })
    await page.reload()
    await bell.click()
    await inbox
      .getByText('Checking every 10 seconds', { exact: true })
      .waitFor()
    const poll = await page.waitForResponse(
      r =>
        r.url().startsWith(api + '/api/admin/notifications/inbox?page=') &&
        r.request().method() === 'GET',
      { timeout: 16000 },
    )
    assert.equal(poll.status(), 200)
    await button('Sign out').click()
    await button('Sign in').waitFor()
    await page.reload()
    await button('Sign in').waitFor()

    const deniedInbox = await page.request.get(
      api + '/api/admin/notifications/inbox',
      { headers: { Origin: site } },
    )
    assert.equal(deniedInbox.status(), 401)
    console.log('Published fixture, search, bag persistence and quantity')
    const variant = await client.productVariant.findUnique({
      where: { sku: credentials.sku },
      include: { product: true },
    })
    assert(
      variant?.isActive &&
        variant.stockQuantity >= 2 &&
        variant.product.isActive &&
        variant.unitShippingWeightGrams,
    )
    await page.setViewportSize({ width: 320, height: 780 })
    await page.goto(root + '?shop')
    for (const [name] of expectedOils) {
      const displayName =
        name === 'White Sesame Oil (White Nuvvula Oil)'
          ? 'White Sesame Oil'
          : name === 'Black Sesame Oil (Black Nuvvula Oil)'
            ? 'Black Sesame Oil'
            : name

      await page
        .locator('.product-grid')
        .getByText(displayName, { exact: true })
        .waitFor()
    }
    console.log('All six varieties visible in the collection')
    await page.getByLabel('Search products').fill('no-match-' + crypto.randomUUID())
    await button('Clear search').click()
    await page.getByLabel('Search products').fill(variant.product.name)
    await page
      .locator('.product-grid button')
      .filter({ hasText: variant.product.name })
      .first()
      .click()
    await page.locator('.detail-copy select').selectOption(variant.id)
    await fits()
    await page.locator('.mns-buy-row button').click()
    await page.getByText('Added to your bag.', { exact: true }).waitFor()
    await button('Shopping cart').click()
    await button('Increase quantity').click()
    await page.locator('.mns-qty b').filter({ hasText: /^2$/ }).waitFor()
    await page.reload()
    await button('Decrease quantity').click()
    await page.locator('.mns-qty b').filter({ hasText: /^1$/ }).waitFor()
    await fits()
    const pin = page.getByLabel('Delivery PIN')
    await pin.fill('000000')
    await page.getByText(/Enter a six-digit PIN/).waitFor()
    const pins =
      env.MNS_ACCEPTANCE_PINS?.split(',') ?? Object.keys(policy.destinations)
    assert(
      pins.length >= 4 &&
        pins.length <= 12 &&
        new Set(pins).size === pins.length,
    )
    const savedAddressPrefix = 'mns:saved-delivery-address:v1:'
    const hasSavedAddress = () => page.evaluate(prefix =>
      Object.keys(localStorage).some(key => key.startsWith(prefix)), savedAddressPrefix)
    assert.equal(await hasSavedAddress(), false)
    for (const code of pins) {
      console.log('Quote and review', code)
      const rule = policy.destinations[code]
      assert(rule)
      const pending = page.waitForResponse(
        r =>
          r.url() === api + '/api/shipping/quote' &&
          r.request().method() === 'POST' &&
          r.request().postDataJSON()?.pincode === code,
      )
      await pin.fill(code)
      // Delivery quote automatically requested after valid PIN entry.
      const response = await pending
      const { data } = await response.json()
      assert.equal(data.destination, code)
      assert(data.city && data.state && data.options.length === 2)
      for (const service of ['standard', 'express']) {
        const choice = data.options.find(o => o.serviceId === service)
        assert(
          choice.available &&
            Date.parse(choice.expiresAt) > Date.parse(data.serverTime),
        )
        assert.equal(
          choice.shippingFeePaise,
          service === 'standard' && variant.pricePaise > 100000
            ? 0
            : feePaise(
                service,
                rule.zone,
                variant.unitShippingWeightGrams,
                rule[service],
              ),
        )
      }
      if (variant.pricePaise > 100000) {
        const standard = data.options.find(o => o.serviceId === 'standard')
        assert(standard?.available && standard.shippingFeePaise === 0)

        await page.getByRole('radio', { name: /Standard/ })
          .waitFor({ state: 'hidden' })
        await page.getByRole('radio', { name: /Express/ })
          .waitFor({ state: 'hidden' })
      } else {
        await page.getByRole('radio', { name: /Standard/ }).check()
      }

      await button('Continue to checkout').click()
      const mobile = page.locator('#guest-customerMobile')
      await mobile.fill('123')
      await mobile.blur()
      await page.getByText(/Enter 10 digits/).waitFor()
      for (const [name, value] of Object.entries({
        customerName: 'Integration Fixture',
        customerMobile: '6999999999',
        house: 'Test cottage',
        street: 'Test approach',
        locality: 'Test village',
      }))
        await page.fill('#guest-' + name, value)
      assert(await mobile.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await fits()
      if (code === pins[0]) {
        const remember = page.getByRole('checkbox', { name: /Remember this address on this device/ })
        assert.equal(await remember.isChecked(), false)
        await remember.check()
        interruptReview = true
        await button('Review order').click()
        await page.getByText(/Order review unavailable/).waitFor()
        interruptReview = false
        assert.equal(await hasSavedAddress(), false)
      }
      const review = page.waitForResponse(
        r =>
          r.url() === api + '/api/checkout/review' &&
          r.request().method() === 'POST',
      )
      await button(code === pins[0] ? 'Retry' : 'Review order').click()
      const result = await review
      const submitted = result.request().postDataJSON()
      assert(
        submitted.city === data.city &&
          submitted.state === data.state &&
          submitted.pincode === code,
      )
      assert(
        submitted.items.length === 1 &&
          submitted.items[0].quantity === 1 &&
          submitted.items[0].productVariantId === variant.id,
      )
      console.log('Review HTTP', result.status())
      const body = await result.json()
      if (!result.ok()) {
        const fields = new Set([
          'house',
          'street',
          'locality',
          'addressLine1',
          'city',
          'state',
          'customerMobile',
          'pincode',
        ])
        console.log(
          'Rejected fields',
          body.errors?.map(e => e.field).filter(f => fields.has(f)),
        )
      }
      assert(result.ok() && body.success)
      assert.equal(
        body.data.totalPaise,
        variant.pricePaise + body.data.shippingFeePaise + Math.floor((variant.pricePaise + 10) / 20),
      )
      assert.equal(body.data.productGstRateBps, 500)
      assert.equal(body.data.taxPaise, Math.floor((variant.pricePaise + 10) / 20))
      await button('Reserve stock').waitFor()
      if (code === pins.at(-1) && env.MNS_ACCEPTANCE_RESERVE === 'true') {
        console.log('Single isolated unpaid hold and same-key replay')
        const reserved = page.waitForResponse(
          r =>
            r.url() === api + '/api/checkout' &&
            r.request().method() === 'POST',
        )
        await button('Reserve stock').click()
        const created = await reserved
        assert.equal(created.status(), 201)
        const original = (await created.json()).data
        const remaining =
          Date.parse(original.reservationExpiresAt) -
          Date.parse(original.serverTime)
        assert(
          remaining > 0 &&
            remaining <= 300000 &&
            original.totalPaise === body.data.totalPaise,
        )
        const request = created.request()
        const replay = await page.request.post(api + '/api/checkout', {
          headers: { 'Idempotency-Key': request.headers()['idempotency-key'] },
          data: request.postDataJSON(),
          maxRedirects: 0,
        })
        assert.equal(replay.status(), 200)
        const recovered = (await replay.json()).data
        assert(
          recovered.orderId === original.orderId &&
            recovered.reservationExpiresAt === original.reservationExpiresAt,
        )
        const holds = await client.stockReservation.findMany({
          where: { orderId: original.orderId },
        })
        assert(
          holds.length === 1 &&
            holds[0].status === 'ACTIVE' &&
            holds[0].quantity === 1,
        )
        await page.getByRole('heading', { name: 'Stock reserved' }).waitFor()
      }
      await button('Back to bag').click()
      if (code === pins[0]) {
        assert.equal(await hasSavedAddress(), true)
        await page.reload()
        const reusedQuote = page.waitForResponse(r =>
          r.url() === api + '/api/shipping/quote' &&
          r.request().method() === 'POST' &&
          r.request().postDataJSON()?.pincode === code)
        await button('Use saved address').click()
        assert.equal(await pin.inputValue(), code)
        assert((await reusedQuote).ok())
        if (variant.pricePaise <= 100000)
          await page.getByRole('radio', { name: /Standard/ }).check()
        await button('Continue to checkout').click()
        assert.equal(await page.locator('#guest-customerName').inputValue(), 'Integration Fixture')
        assert.equal(await page.locator('#guest-customerMobile').inputValue(), '6999999999')
        assert.equal(await page.locator('#guest-house').inputValue(), 'Test cottage')
        await button('Back to bag').click()
        await button('Remove saved address').click()
        assert.equal(await hasSavedAddress(), false)
        console.log('Saved address opt-in, reload, reuse and removal verified')
      } else assert.equal(await hasSavedAddress(), false)
    }
    await button('Remove item').click()
    await page.getByText('Your bag is empty').waitFor()
    console.log('Browser errors', errors.length)
    assert(!errors.length)
    console.log(
      'Browser checks finished. No payments or fulfilment changes. Inbox read flag restored.',
    )
  } catch (error) {
    console.error('BROWSER FAILURE TYPE:', error?.name)
    const locations = String(error?.stack ?? '')
      .match(/(?:browser-acceptance|integration)\.mjs:\d+:\d+/g)
    console.error('FAILURE LOCATIONS:', locations ?? [])
    throw error
  } finally {
    await browser.close()
  }
}
