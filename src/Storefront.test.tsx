import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Home, HomeOilCarousel, ProductGrid } from './Storefront'
import type { CatalogueProduct } from './catalogue'

const featured = ['groundnut', 'sunflower', 'sesame']

function product(slug: string): CatalogueProduct {
  return {
    id: slug,
    name: slug,
    slug,
    description: null,
    sortOrder: 0,
    category: null,
    published: true,
    images: [
      {
        id: `${slug}-image`,
        imageUrl: `/optimized/${slug}.webp`,
        altText: null,
        sortOrder: 0,
      },
    ],
    variants: [],
  }
}

function heroImages(items: CatalogueProduct[]) {
  const html = renderToStaticMarkup(
    <Home items={items} shop={() => {}} onOpen={() => {}} />,
  )
  const hero = html.match(/<div class="bottles">([\s\S]*?)<\/div>/)
  expect(hero).not.toBeNull()
  return Array.from(
    (hero?.[1] ?? '').matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g),
    match => match[1],
  )
}

it.each(['demo', 'api'] as const)(
  'renders all three featured bottles in %s mode',
  mode => {
    const slugs = featured.map(slug => (mode === 'demo' ? `${slug}-oil` : slug))
    expect(heroImages(slugs.map(product))).toEqual(
      slugs.map(slug => `/optimized/${slug}.webp`),
    )
  },
)

it('does not render featured products missing from the catalogue', () => {
  expect(heroImages([product('sunflower')])).toEqual([
    '/optimized/sunflower.webp',
  ])
})

it('handles an empty catalogue without injecting demo bottles', () => {
  expect(heroImages([])).toEqual([])
})

it('shows a single active oil on the homepage and every oil in the shop grid', () => {
  const items = ['black', 'coconut', 'sunflower'].map(product)
  const home = renderToStaticMarkup(
    <Home items={items} shop={() => {}} onOpen={() => {}} />,
  )
  expect(home).toContain('aria-label="Our oils carousel"')
  expect(home).toContain('data-active-product="black"')
  expect(home).toContain('aria-label="View black"')
  expect(home).not.toContain('aria-label="View coconut"')
  expect(home).not.toContain('class="product-grid"')
  const shop = renderToStaticMarkup(
    <ProductGrid items={items} onOpen={() => {}} />,
  )
  expect(shop).toContain('class="product-grid"')
  for (const item of items)
    expect(shop).toContain('<strong>' + item.name + '</strong>')
})

it('omits rolling controls for zero or one oil', () => {
  expect(
    renderToStaticMarkup(<HomeOilCarousel items={[]} onOpen={() => {}} />),
  ).toBe('')
  const html = renderToStaticMarkup(
    <HomeOilCarousel items={[product('one')]} onOpen={() => {}} />,
  )
  expect(html).toContain('aria-label="View one"')
  expect(html).not.toContain('aria-label="Next oil"')
})
