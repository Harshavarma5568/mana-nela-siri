import { services } from '../shipping'
import { record, requireField, text } from './validation'

export const dispatchPin = '500070'
export const zones = ['Local', 'Within state', 'Zone/Metro', 'Other states']
export const bands = [
  'Up to 500 g',
  '501–1,000 g',
  '1,001–1,500 g',
  '1,501–2,000 g',
  '2,001–3,000 g',
  '3,001–4,000 g',
  '4,001–5,000 g',
  'Additional kg',
]
export type Service = keyof typeof services
export const serviceIds = Object.keys(services) as Service[]
export type Rates = Record<Service, number[][]>
export type Tariff = {
  version: number
  origin: string
  rates: Rates
  reason: string
}

// The coordination chart is in rupees. Keep all versioned amounts in paise.
function paise(rows: number[][]) {
  return rows.map(row => row.map(value => value * 100))
}
export const baseline: Tariff = {
  version: 1,
  origin: dispatchPin,
  reason: 'Project coordination chart (unverified)',
  rates: {
    standard: paise([
      [27, 31, 34, 35],
      [31, 44, 51, 57],
      [36, 58, 70, 80],
      [45, 80, 100, 115],
      [57, 100, 125, 145],
      [69, 120, 150, 175],
      [81, 140, 175, 205],
      [15, 20, 25, 30],
    ]),
    express: paise([
      [28, 36, 40, 47],
      [31, 49, 65, 71],
      [36, 64, 110, 150],
      [45, 89, 140, 190],
      [57, 111, 190, 250],
      [69, 133, 235, 305],
      [81, 156, 275, 350],
      [15, 25, 60, 65],
    ]),
  },
}
export function validateTariff(
  value: unknown,
  version: number,
): asserts value is Tariff {
  requireField(
    record(value) &&
      value.version === version &&
      value.origin === dispatchPin &&
      text(value.reason) &&
      record(value.rates),
    'Check the tariff version, dispatch PIN and change reason.',
  )
  for (const id of serviceIds) {
    const rows = value.rates[id]
    requireField(
      Array.isArray(rows) && rows.length === bands.length,
      'Missing weight bands.',
    )
    for (const row of rows as unknown[]) {
      requireField(
        Array.isArray(row) && row.length === zones.length,
        'Missing tariff zones.',
      )
      for (const fee of row as unknown[])
        requireField(
          typeof fee === 'number' && Number.isSafeInteger(fee) && fee > 0,
          'Enter a positive rate for every zone, with at most two decimal places.',
        )
    }
  }
}
export function parseRate(raw: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return NaN
  const [whole, fraction = ''] = raw.split('.')
  return Number(whole + fraction.padEnd(2, '0'))
}
