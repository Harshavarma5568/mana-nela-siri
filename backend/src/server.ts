import { cleanUploads } from "./owner/uploads.js";
import app from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";

const server = app.listen({ port: env.PORT, ...(process.env.MNS_LOCAL_ONLY === "true" ? { host: "127.0.0.1" } : {}) }, () => {
  console.log(`MANA NELA SIRI API listening on port ${env.PORT}`);
  console.log(`Environment: ${env.NODE_ENV}`);
});

const cleanupInterval = 60 * 60 * 1000;
async function sweep() {
  try {
    await cleanUploads();
  } catch {
    console.error("Image cleanup unavailable");
  }
  setTimeout(sweep, cleanupInterval).unref();
}
if (process.env.IMAGE_STORAGE_PROVIDER) void sweep();

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;

  isShuttingDown = true;
  console.log(`${signal} received. Starting graceful shutdown...`);

  server.close(async (serverError) => {
    if (serverError) {
      console.error("HTTP server shutdown error.");
    }

    try {
      await prisma.$disconnect();
      console.log("Database connection closed.");
    } catch {
      console.error("Database disconnect error.");
      process.exitCode = 1;
    }

    if (serverError) {
      process.exitCode = 1;
    }

    console.log("Graceful shutdown completed.");
  });
}

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

server.on("error", () => {
  console.error("HTTP server error.");
  process.exitCode = 1;
});