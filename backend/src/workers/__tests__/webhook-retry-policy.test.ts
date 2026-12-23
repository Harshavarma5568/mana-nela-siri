import test from "node:test";
import assert from "node:assert/strict";

import {
  BASE_RETRY_DELAY_MS,
  MAX_RETRY_DELAY_MS,
  getWebhookRetryDelay,
} from "../webhook-retry-policy.js";

test("first retry waits 5 seconds", () => {
  assert.equal(getWebhookRetryDelay(1), 5_000);
});

test("second retry waits 10 seconds", () => {
  assert.equal(getWebhookRetryDelay(2), 10_000);
});

test("third retry waits 20 seconds", () => {
  assert.equal(getWebhookRetryDelay(3), 20_000);
});

test("retry delay doubles exponentially", () => {
  assert.equal(getWebhookRetryDelay(4), 40_000);
  assert.equal(getWebhookRetryDelay(5), 80_000);
});

test("retry delay never exceeds 15 minutes", () => {
  assert.equal(getWebhookRetryDelay(10), MAX_RETRY_DELAY_MS);
  assert.equal(getWebhookRetryDelay(20), MAX_RETRY_DELAY_MS);
});

test("attempt zero uses the base delay", () => {
  assert.equal(getWebhookRetryDelay(0), BASE_RETRY_DELAY_MS);
});
