import type { Paise } from './commerce'

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

export function formatINR(paise: Paise): string {
  return Number.isSafeInteger(paise) ? inr.format(paise / 100) : '\u2014'
}

// Demo storage and the admin price input use rupees.
export function rupeesToPaise(rupees: number): Paise {
  return Math.round(rupees * 100)
}
