import { socialLinks } from '../socialLinks'
export const initialSettings = {
  store: 'Mana Nela Siri',
  business: '',
  address: '',
  email: '',
  phone: '',
  instagram: socialLinks[0].href as string,
  youtube: socialLinks[1].href as string,
  stock: 'All variants',
  policy: '',
  title: 'Mana Nela Siri',
  description: '',
}
export type Preferences = typeof initialSettings
export const stockOptions = ['All variants', 'Low and out of stock']
function profile(value: string, host: string) {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      [host, 'www.' + host].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname !== '/' &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}
export function validate(p: Preferences) {
  if (
    Object.values(p).some(
      v => typeof v !== 'string' || v.length > 2000 || /[<>]/.test(v),
    )
  )
    return 'Use plain text up to 2,000 characters per field.'
  if (!p.store.trim() || !p.title.trim())
    return 'Enter a store name and SEO title.'
  if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email))
    return 'Check the contact email.'
  if (p.phone && !/^\+?\d{7,15}$/.test(p.phone))
    return 'Enter 7–15 phone digits with an optional leading plus.'
  if (
    !profile(p.instagram, 'instagram.com') ||
    !profile(p.youtube, 'youtube.com')
  )
    return 'Use HTTPS Instagram and YouTube profile links on their own domains.'
  if (!stockOptions.includes(p.stock)) return 'Choose an inventory view.'
  return ''
}
