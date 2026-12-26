import { expect, it } from 'vitest'
import { formatINR, rupeesToPaise } from './currency'

it.each([
  [0, '0'],
  [1, '0.01'],
  [99999, '999.99'],
  [100000, '1,000'],
  [12345678, '1,23,456.78'],
] as const)('formats %i paise with Indian grouping', (paise, amount) => {
  expect(formatINR(paise)).toBe('\u20b9' + amount)
})

it.each([NaN, Infinity, -Infinity, 0.5, 2 ** 53])(
  'does not display invalid paise %s as money',
  value => {
    expect(formatINR(value)).toBe('\u2014')
  },
)

it.each([0, 1, 29, 12345, 100000])(
  'round trips %i paise via stored rupees',
  paise => {
    expect(rupeesToPaise(paise / 100)).toBe(paise)
  },
)

it('rounds floating-point noise to whole paise', () => {
  expect(rupeesToPaise(0.1 + 0.2)).toBe(30)
})
