import { prisma } from "../config/prisma.js";
import { processRazorpayWebhookEvent } from "./webhook-processor.service.js";
import {
  MAX_WEBHOOK_ATTEMPTS,
  getWebhookRetryDelay,
} from "./webhook-retry-policy.js";

const POLL_INTERVAL_MS = 1_000;

const LEASE_MINUTES = 5;
const HEARTBEAT_INTERVAL_MS = 60_000;

interface ClaimedWebhook {
  id: string;
  processingAttempts: number;
  lockedUntil: Date;
}

let shuttingDown = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function claimNextWebhook(): Promise<ClaimedWebhook | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "WebhookEvent"
      SET
        "processingStatus" = 'FAILED',
        "lockedUntil" = NULL,
        "processingError" = 'Maximum processing attempts reached after worker lease expired.',
        "updatedAt" = NOW()
      WHERE
        "processingStatus" = 'PROCESSING'
        AND "lockedUntil" IS NOT NULL
        AND "lockedUntil" <= NOW()
        AND "processingAttempts" >= ${MAX_WEBHOOK_ATTEMPTS}
    `;

    const claimed = await tx.$queryRaw<ClaimedWebhook[]>`
      WITH candidate AS (
        SELECT "id"
        FROM "WebhookEvent"
        WHERE
          "processingStatus" = 'RECEIVED'
          OR (
            "processingStatus" = 'PROCESSING'
            AND "lockedUntil" IS NOT NULL
            AND "lockedUntil" <= NOW()
            AND "processingAttempts" < ${MAX_WEBHOOK_ATTEMPTS}
          )
          OR (
            "processingStatus" = 'FAILED'
            AND "lockedUntil" IS NOT NULL
            AND "lockedUntil" <= NOW()
            AND "processingAttempts" < ${MAX_WEBHOOK_ATTEMPTS}
          )
        ORDER BY "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE "WebhookEvent" AS event
      SET
        "processingStatus" = 'PROCESSING',
        "processingAttempts" = event."processingAttempts" + 1,
        "lastAttemptAt" = NOW(),
        "lockedUntil" = NOW() + (${LEASE_MINUTES} * INTERVAL '1 minute'),
        "processingError" = NULL,
        "updatedAt" = NOW()
      FROM candidate
      WHERE event."id" = candidate."id"
      RETURNING
        event."id",
        event."processingAttempts",
        event."lockedUntil"
    `;

    return claimed[0] ?? null;
  });
}

async function renewLease(event: ClaimedWebhook): Promise<boolean> {
  const nextLease = new Date(
    Date.now() + LEASE_MINUTES * 60 * 1_000,
  );

  const result = await prisma.webhookEvent.updateMany({
    where: {
      id: event.id,
      processingStatus: "PROCESSING",
      lockedUntil: event.lockedUntil,
    },
    data: {
      lockedUntil: nextLease,
    },
  });

  if (result.count !== 1) {
    return false;
  }

  event.lockedUntil = nextLease;
  return true;
}
async function markProcessed(event: ClaimedWebhook): Promise<void> {
  const result = await prisma.webhookEvent.updateMany({
    where: {
      id: event.id,
      processingStatus: "PROCESSING",
      lockedUntil: event.lockedUntil,
    },
    data: {
      processingStatus: "PROCESSED",
      processedAt: new Date(),
      lockedUntil: null,
      processingError: null,
    },
  });

  if (result.count !== 1) {
    throw new Error(`Could not finalize webhook event ${event.id}.`);
  }
}


async function markFailed(event: ClaimedWebhook): Promise<void> {
  const terminal = event.processingAttempts >= MAX_WEBHOOK_ATTEMPTS;
  const retryAt = new Date(
    Date.now() + getWebhookRetryDelay(event.processingAttempts),
  );

  const result = await prisma.webhookEvent.updateMany({
    where: {
      id: event.id,
      processingStatus: "PROCESSING",
      lockedUntil: event.lockedUntil,
    },
    data: {
      processingStatus: "FAILED",
      processingError: terminal ? "RETRY_LIMIT_REACHED" : "PROCESSING_FAILED",
      lockedUntil: terminal ? null : retryAt,
    },
  });

  if (result.count !== 1) {
    throw new Error(`Could not record failure for webhook ${event.id}.`);
  }

  if (terminal) {
    process.stderr.write(
      `[webhook-worker] Event ${event.id} exhausted ${MAX_WEBHOOK_ATTEMPTS} attempts.\n`,
    );
  } else {
    process.stderr.write(
      `[webhook-worker] Event ${event.id} failed on attempt ` +
      `${event.processingAttempts}; retry scheduled.\n`,
    );
  }
}

async function processClaimedWebhook(
  event: ClaimedWebhook,
): Promise<void> {
  let heartbeatInFlight: Promise<void> | null = null;
  let leaseLost = false;

  const heartbeatTimer = setInterval(() => {
    if (heartbeatInFlight || leaseLost) {
      return;
    }

    heartbeatInFlight = (async () => {
      try {
        const renewed = await renewLease(event);

        if (!renewed) {
          leaseLost = true;
          process.stderr.write(
            `[webhook-worker] Lease lost for event ${event.id}.\n`,
          );
        }
      } catch {
        leaseLost = true;
        process.stderr.write(
          "[webhook-worker] Lease renewal failed.\n",
        );
      }
    })().finally(() => {
      heartbeatInFlight = null;
    });
  }, HEARTBEAT_INTERVAL_MS);

  try {
    await processRazorpayWebhookEvent(event.id);

    clearInterval(heartbeatTimer);
    if (heartbeatInFlight) {
      await heartbeatInFlight;
    }

    if (leaseLost) {
      process.stderr.write(
        `[webhook-worker] Skipping finalization for event ${event.id}; lease ownership was lost.\n`,
      );
      return;
    }

    await markProcessed(event);

    process.stdout.write(
      `[webhook-worker] Processed event ${event.id} ` +
      `(attempt ${event.processingAttempts}).\n`,
    );
  } catch {
    clearInterval(heartbeatTimer);
    if (heartbeatInFlight) {
      await heartbeatInFlight;
    }

    if (leaseLost) {
      process.stderr.write(
        `[webhook-worker] Skipping failure update for event ${event.id}; lease ownership was lost.\n`,
      );
      return;
    }

    try {
      await markFailed(event);
    } catch (recordError) {
      process.stderr.write(
        "[webhook-worker] Failure recording unavailable.\n",
      );
      throw recordError;
    }
  } finally {
    clearInterval(heartbeatTimer);
  }
}
async function runWorker(): Promise<void> {
  process.stdout.write("[webhook-worker] Started.\n");

  while (!shuttingDown) {
    try {
      const event = await claimNextWebhook();

      if (event) {
        await processClaimedWebhook(event);
        continue;
      }
    } catch {
      process.stderr.write(
        "[webhook-worker] Polling failed.\n",
      );
    }

    if (!shuttingDown) {
      await sleep(POLL_INTERVAL_MS);
    }
  }

  process.stdout.write("[webhook-worker] Stopping after current work.\n");
}

process.once("SIGINT", () => {
  shuttingDown = true;
});

process.once("SIGTERM", () => {
  shuttingDown = true;
});

try {
  await runWorker();
} catch {
  process.stderr.write(
    "[webhook-worker] Worker stopped unexpectedly.\n",
  );
  process.exitCode = 1;
} finally {
  try {
    await prisma.$disconnect();
    process.stdout.write("[webhook-worker] Database connection closed.\n");
  } catch {
    process.stderr.write("[webhook-worker] Disconnect failed.\n");
    process.exitCode = 1;
  }
}