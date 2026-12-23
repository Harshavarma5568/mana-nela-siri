export const MAX_WEBHOOK_ATTEMPTS = 10;
export const BASE_RETRY_DELAY_MS = 5_000;
export const MAX_RETRY_DELAY_MS = 15 * 60 * 1_000;

export function getWebhookRetryDelay(attempt: number): number {
  const exponentialDelay =
    BASE_RETRY_DELAY_MS * Math.pow(2, Math.max(0, attempt - 1));

  return Math.min(exponentialDelay, MAX_RETRY_DELAY_MS);
}
