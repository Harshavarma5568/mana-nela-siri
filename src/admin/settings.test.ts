import { expect, it, vi } from 'vitest'
import { initialSettings, validate } from './settings'
import { previewSettings } from './settingsMock'
it.each([
  { store: ' ' },
  { title: '' },
  { phone: 'oops' },
  { email: 'bad' },
  { instagram: 'https://instagram.com.example.org/x' },
  { youtube: 'http://youtube.com/x' },
  { youtube: 'https://user@youtube.com/x' },
  { policy: '<script>' },
  { stock: 'unknown' },
])('rejects invalid preferences %#', patch => {
  const client = previewSettings()
  expect(() => client.save({ ...initialSettings, ...patch })).toThrow()
  expect(client.read()).toEqual(initialSettings)
})
it('isolates settings between owner sessions', () => {
  expect(validate(initialSettings)).toBe('')
  const client = previewSettings()
  client.save({ ...initialSettings, store: 'Preview' })
  expect(client.read().store).toBe('Preview')
  expect(previewSettings().read()).toEqual(initialSettings)
})
it('blocks production preview access', () => {
  vi.stubEnv('DEV', false)
  try {
    expect(() => previewSettings()).toThrow()
  } finally {
    vi.unstubAllEnvs()
  }
})
