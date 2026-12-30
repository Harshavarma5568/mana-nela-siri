import { Router } from "express";
import { prisma } from "../config/prisma.js";

const healthRouter = Router();

// Process liveness: no database dependency.
healthRouter.get("/live", (_req, res) => {
  res.status(200).json({
    success: true,
    service: "MANA NELA SIRI API",
    status: "alive",
    checkoutContract: "structured-address-v1",
    timestamp: new Date().toISOString()
  });
});

// Database readiness: verifies PostgreSQL connectivity.
healthRouter.get("/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      success: true,
      service: "MANA NELA SIRI API",
      status: "ready",
      database: "connected",
      timestamp: new Date().toISOString()
    });
  } catch {
    console.error("Readiness check failed.");

    res.status(503).json({
      success: false,
      service: "MANA NELA SIRI API",
      status: "not_ready",
      database: "unavailable",
      timestamp: new Date().toISOString()
    });
  }
});

export default healthRouter;