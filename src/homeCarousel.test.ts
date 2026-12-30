import { expect, it } from 'vitest'
import { moveCarousel, type CarouselPosition } from './homeCarousel'

const initial: CarouselPosition = {
  index: 0,
  previous: null,
  direction: 1,
  revision: 0,
}

it('rolls one oil at a time and loops seamlessly in both directions', () => {
  let position = initial
  for (const index of [1, 2, 3, 4, 5, 0]) {
    const previous = position.index
    position = moveCarousel(position, 6, 1)
    expect(position).toMatchObject({ index, previous, direction: 1 })
  }
  expect(moveCarousel(position, 6, -1)).toMatchObject({
    index: 5,
    direction: -1,
  })
})

it('supports direct selection without moving empty or single-product collections', () => {
  expect(moveCarousel(initial, 0, 1)).toBe(initial)
  expect(moveCarousel(initial, 1, 1)).toBe(initial)
  expect(moveCarousel(initial, 6, 1, 3)).toMatchObject({
    index: 3,
    previous: 0,
  })
  expect(moveCarousel(initial, 6, 1, 0)).toBe(initial)
  expect(moveCarousel(initial, 6, 1, 6)).toBe(initial)
})
