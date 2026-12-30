import { writeFile } from "node:fs/promises";
import { prisma } from "../config/prisma.js";
import { releaseExpiredReservations } from "../services/inventory.service.js";
import { runInventoryLoop } from "./loop.js";

const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

function log(message: string) {
  process.stderr.write(`[inventory-worker] ${message}\n`);
}

try {
  log("Started.");
  await runInventoryLoop(controller.signal, async limit => {
    const batch = await releaseExpiredReservations(limit);
    if (process.env.MNS_MANAGED_WORKER === "true") {
      await writeFile(new URL("./worker.ready", import.meta.url), String(process.pid));
    }
    return batch;
  }, log);
} catch {
  log("Unexpected worker failure.");
  process.exitCode = 1;
} finally {
  try {
    await prisma.$disconnect();
    log("Stopped.");
  } catch {
    log("Disconnect failed.");
    process.exitCode = 1;
  }
}
