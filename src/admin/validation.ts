export class InvalidEdit extends Error {}
export class Conflict extends Error {}
export function requireField(ok: unknown, message: string): asserts ok {
  if (!ok) throw new InvalidEdit(message)
}
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
export function text(v: unknown): v is string {
  return typeof v === 'string' && !!v.trim()
}
