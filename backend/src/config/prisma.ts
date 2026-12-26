import "./env.js";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  // Formatted Prisma errors may include query arguments such as delivery
  // addresses. Callers handle failures without logging request data.
  new PrismaClient({ log: [] });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}