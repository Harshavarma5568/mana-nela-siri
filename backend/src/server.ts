import app from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";

const server = app.listen(env.PORT, () => {
  console.log(`MANA NELA SIRI API listening on port ${env.PORT}`);
  console.log(`Environment: ${env.NODE_ENV}`);
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;

  isShuttingDown = true;
  console.log(`${signal} received. Starting graceful shutdown...`);

  server.close(async (serverError) => {
    if (serverError) {
      console.error("HTTP server shutdown error:", serverError);
    }

    try {
      await prisma.$disconnect();
      console.log("Database connection closed.");
    } catch (error) {
      console.error("Database disconnect error:", error);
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

server.on("error", (error) => {
  console.error("HTTP server error:", error);
  process.exitCode = 1;
});