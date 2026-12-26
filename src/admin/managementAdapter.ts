import {
  Conflict,
  validateSnapshot,
  type Snapshot,
  type Command,
} from './management'
type Request = { revision: number; command: Command }
type Source = (request: Request | null, signal: AbortSignal) => Promise<unknown>
export function managementAdapter(source: Source) {
  return async (
    request: Request | null,
    signal: AbortSignal,
  ): Promise<Snapshot> => {
    signal.throwIfAborted()
    const response = await source(request, signal)
    signal.throwIfAborted()
    if (!response || typeof response !== 'object' || !('status' in response))
      throw Error()
    if (response.status === 409) throw new Conflict()
    if (response.status !== 200 || !('data' in response)) throw Error()
    validateSnapshot(response.data)
    if (request && response.data.revision !== request.revision + 1)
      throw Error()
    return response.data
  }
}
