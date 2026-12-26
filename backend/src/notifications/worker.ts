import { setTimeout as delay } from "node:timers/promises";
import { prisma } from "../config/prisma.js";
import { batch, config } from "./queue.js";

const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
try {
  const c = config();
  let wait = 2000;
  while (!controller.signal.aborted) {
    try {
      await batch(c, controller.signal);
      wait = 2000;
    } catch {
      process.stderr.write("Notification batch failed.\n");
      wait = Math.min(60000, wait * 2);
    }
    await delay(wait, undefined, { signal: controller.signal }).catch(() => {});
  }
} catch {
  process.stderr.write("Notification worker unavailable.\n");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect().catch(() => {
    process.exitCode = 1;
  });
}
