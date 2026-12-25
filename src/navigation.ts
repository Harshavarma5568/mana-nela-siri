const screens = [
  'home',
  'products',
  'detail',
  'cart',
  'checkout',
  'success',
  'orders',
  'admin',
] as const
export type Screen = (typeof screens)[number]

// History entries can outlive the in-memory cart and confirmation.
export function restoreScreen(
  value: unknown,
  ready: boolean,
  currentConfirmation = false,
): Screen {
  const screen = screens.find(item => item === value)
  if (screen === 'checkout' && !ready) return 'cart'
  if (screen === 'success' && !currentConfirmation) return 'orders'
  return screen ?? 'home'
}
