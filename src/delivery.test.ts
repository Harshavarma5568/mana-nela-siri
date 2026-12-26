import { expect, it } from 'vitest'
import { deliveryErrors } from './delivery'

const details = {
  name: 'Demo Guest',
  phone: '9000000000',
  address: 'Example Road',
  city: 'Hyderabad',
  pincode: '500070',
}

it.each([
  ['city', '   '],
  ['city', '123'],
  ['name', '...'],
  ['address', '\n '],
  ['phone', '5000000000'],
  ['phone', '900000000'],
  ['pincode', '000000'],
  ['pincode', '012345'],
  ['pincode', '50007'],
])('flags invalid %s values', (field, value) => {
  expect(Object.keys(deliveryErrors({ ...details, [field]: value }))).toEqual([
    field,
  ])
})

it('accepts Indian scripts without assuming serviceability', () => {
  expect(deliveryErrors({ ...details, city: 'హైదరాబాద్' })).toEqual({})
})
