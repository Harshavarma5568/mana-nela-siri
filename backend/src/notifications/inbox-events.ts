// Signal only after commit. Clients always fetch details through owner authentication.
const listeners = new Set<(owner?: string) => void>();

export function subscribeInbox(listener: (owner?: string) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function inboxChanged(owner?: string) {
  for (const listener of listeners) {
    try {
      listener(owner);
    } catch {
      // A broken stream must never turn a committed payment into a failure.
      listeners.delete(listener);
    }
  }
}
