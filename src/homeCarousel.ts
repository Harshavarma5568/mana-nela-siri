export type CarouselPosition = {
  index: number
  previous: number | null
  direction: 1 | -1
  revision: number
}

export function moveCarousel(
  current: CarouselPosition,
  count: number,
  direction: 1 | -1,
  target?: number,
): CarouselPosition {
  if (count < 2) return current
  const index = Math.min(current.index, count - 1)
  const next = target ?? (index + direction + count) % count
  if (!Number.isInteger(next) || next < 0 || next >= count || next === index)
    return current
  return {
    index: next,
    previous: index,
    direction,
    revision: current.revision + 1,
  }
}
