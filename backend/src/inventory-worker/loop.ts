import { setTimeout as sleep } from "node:timers/promises";

const BATCH_SIZE = 20;

export async function runInventoryLoop(
  signal: AbortSignal,
  release: (limit: number) => Promise<{ releasedCount: number }>,
  log: (message: string) => void,
  wait: (ms: number) => Promise<void> = ms => sleep(ms, undefined, { signal }),
) {
  let limit = BATCH_SIZE;
  let backoff = 1000;
  while (!signal.aborted) {
    let delay = 5000;
    try {
      const { releasedCount } = await release(limit);
      backoff = 1000;
      if (releasedCount) log(`Released ${releasedCount} expired reservations.`);
      if (releasedCount === limit) continue;
      limit = BATCH_SIZE;
    } catch {
      // Reduce transaction duration on slow connections while draining backlog.
      limit = Math.max(1, Math.floor(limit / 2));
      delay = backoff;
      backoff = Math.min(60000, backoff * 2);
      log(`Expiry batch failed. Retrying in ${delay} ms.`);
    }
    if (!signal.aborted) {
      try {
        await wait(delay);
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  }
}
