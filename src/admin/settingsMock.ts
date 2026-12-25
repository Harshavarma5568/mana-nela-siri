import { initialSettings, validate, type Preferences } from './settings'
export function previewSettings() {
  if (!import.meta.env.DEV) throw Error('Preview unavailable')
  let saved = { ...initialSettings }
  return {
    read: () => ({ ...saved }),
    save(value: Preferences) {
      const error = validate(value)
      if (error) throw Error(error)
      saved = { ...value }
    },
  }
}
