export type OwnerSession =
  | { state: 'active'; ownerId: string; expiresAt: number }
  | { state: 'unauthorized' | 'expired' }
export type OwnerAdapter = {
  login: (signal: AbortSignal) => Promise<unknown>
  session: (signal: AbortSignal) => Promise<unknown>
  logout: (signal: AbortSignal) => Promise<unknown>
}

// Provisional contract. Only the backend can authorize the owner and revoke a session.
export function decodeSession(value: unknown, now = Date.now()): OwnerSession {
  if (!value || typeof value !== 'object' || !('status' in value))
    throw Error('Invalid session')
  if (value.status === 'expired') return { state: 'expired' }
  if (value.status === 'unauthorized') return { state: 'unauthorized' }
  if (
    value.status !== 'active' ||
    !('role' in value) ||
    value.role !== 'owner' ||
    !('ownerId' in value) ||
    typeof value.ownerId !== 'string' ||
    !value.ownerId.trim() ||
    !('expiresAt' in value) ||
    typeof value.expiresAt !== 'number' ||
    !Number.isSafeInteger(value.expiresAt)
  )
    throw Error('Invalid owner session')
  return value.expiresAt <= now
    ? { state: 'expired' }
    : { state: 'active', ownerId: value.ownerId, expiresAt: value.expiresAt }
}
