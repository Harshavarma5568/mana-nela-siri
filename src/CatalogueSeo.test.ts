import { expect, it } from 'vitest'
import { metadata } from './CatalogueSeo'
it('regenerates from current copy without adding claims or splitting words', () => {
  const description = 'word '.repeat(31) + 'longer ending'
  const item = { name: 'Oil', description }
  expect(metadata(item)).toEqual({
    title: 'Oil | Mana Nela Siri',
    description: 'word '.repeat(31).trim(),
  })
  expect(
    metadata({ ...item, name: 'New', description: 'Short  text.' }),
  ).toEqual({ title: 'New | Mana Nela Siri', description: 'Short text.' })
  expect(metadata({ name: 'Category', description: null }).description).toBe('')
})
it('respects independent overrides', () => {
  expect(
    metadata({ name: 'Category', seoDescription: 'Custom', seoTitle: 'Title' }),
  ).toEqual({ title: 'Title', description: 'Custom' })
  expect(metadata({ name: 'Oil', seoDescription: 'Manual' }).title).toBe(
    'Oil | Mana Nela Siri',
  )
})
