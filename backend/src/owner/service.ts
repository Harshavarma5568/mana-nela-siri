import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { digest, matchesPassword, hashPassword, type Policy } from "./security.js";

type Tx = Prisma.TransactionClient;
type Event = "LOGIN_FAILED" | "LOGIN" | "LOGOUT" | "EXPIRED" | "FORBIDDEN" |
  "PASSWORD_CHANGED" | "PASSWORD_REJECTED" | "PROVISIONED" | "CSRF_DENIED" |
  "ORIGIN_DENIED" | "RATE_LIMITED" | "INVALID_SESSION";

export function audit(action: Event, adminId?: string, tx: Tx = prisma) {
  return tx.auditLog.create({ data: { action: "OWNER_" + action, entityType: "AdminUser", adminId } });
}

async function lockAdmin(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "AdminUser" WHERE "id" = ${id} FOR UPDATE`;
}

export async function login(email: string, password: string, policy: Policy, previous?: string) {
  const user = await prisma.adminUser.findUnique({ where: { email } });
  const valid = await matchesPassword(user?.passwordHash, password);
  if (!user || !valid || !user.isActive || user.role !== "OWNER") {
    await audit("LOGIN_FAILED");
    return null;
  }
  return prisma.$transaction(async tx => {
    await lockAdmin(tx, user.id);
    const current = await tx.adminUser.findUnique({ where: { id: user.id } });
    if (!current?.isActive || current.role !== "OWNER" || current.passwordHash !== user.passwordHash) {
      await audit("LOGIN_FAILED", undefined, tx);
      return null;
    }
    const token = randomBytes(32).toString("base64url");
    const now = Date.now();
    const expires = new Date(now + policy.absolute);
    const idle = new Date(now + policy.idle);
    await tx.$executeRaw`DELETE FROM "AdminSession" WHERE "adminId" = ${user.id}
      AND ("idleExpiresAt" <= ${new Date(now)} OR "tokenHash" = ${previous ? digest(previous) : ""})`;
    await tx.$executeRaw`INSERT INTO "AdminSession" ("tokenHash","adminId","idleExpiresAt","expiresAt")
      VALUES (${digest(token)}, ${user.id}, ${idle}, ${expires})`;
    await audit("LOGIN", user.id, tx);
    return { token, ownerId: user.id, expiresAt: idle.getTime(), absolute: expires };
  });
}

type Session = { adminId: string; idleExpiresAt: Date; expiresAt: Date };

export async function authenticate(token: string, policy: Policy, renew = true) {
  const key = digest(token);
  return prisma.$transaction(async tx => {
    const [session] = await tx.$queryRaw<Session[]>`
      SELECT s."adminId", s."idleExpiresAt", s."expiresAt"
      FROM "AdminSession" s JOIN "AdminUser" a ON a."id" = s."adminId"
      WHERE s."tokenHash" = ${key} FOR UPDATE OF a`;
    if (!session) {
      await audit("INVALID_SESSION", undefined, tx);
      return { status: "unauthorized" } as const;
    }
    const user = await tx.adminUser.findUnique({ where: { id: session.adminId },
      select: { role: true, isActive: true } });
    const now = Date.now();
    const expired = session.idleExpiresAt.getTime() <= now || session.expiresAt.getTime() <= now;
    if (!user?.isActive || user.role !== "OWNER" || expired) {
      await tx.$executeRaw`DELETE FROM "AdminSession" WHERE "tokenHash" = ${key}`;
      await audit(expired ? "EXPIRED" : "FORBIDDEN", session.adminId, tx);
      return { status: expired ? "expired" : "forbidden" } as const;
    }
    // Passive notification traffic must not keep unattended owner sessions alive.
    if (!renew) return { status: "active", role: "owner", ownerId: session.adminId,
      expiresAt: Math.min(session.expiresAt.getTime(), session.idleExpiresAt.getTime()) } as const;
    const expiresAt = Math.min(session.expiresAt.getTime(), now + policy.idle);
    const changed = await tx.$executeRaw`UPDATE "AdminSession" SET "idleExpiresAt" = ${new Date(expiresAt)}
      WHERE "tokenHash" = ${key} AND "idleExpiresAt" > ${new Date(now)} AND "expiresAt" > ${new Date(now)}`;
    if (changed !== 1) return { status: "unauthorized" } as const;
    return { status: "active", role: "owner", ownerId: session.adminId, expiresAt } as const;
  });
}

export async function logout(id: string, token: string, deviceId?: string, endpointHash?: string) {
  await prisma.$transaction(async tx => {
    await lockAdmin(tx, id);
    await tx.$executeRaw`DELETE FROM "AdminSession" WHERE "tokenHash" = ${digest(token)} AND "adminId" = ${id}`;
    if (deviceId) {
      await tx.$executeRaw`DELETE FROM "PushDevice" WHERE id=${deviceId} AND "adminId"=${id}`;
    }
    if (endpointHash) {
      await tx.$executeRaw`DELETE FROM "PushDevice" WHERE "adminId"=${id}
        AND encode(sha256(convert_to(endpoint,'UTF8')),'hex')=${endpointHash}`;
    }
    await audit("LOGOUT", id, tx);
  });
}

export async function changePassword(id: string, token: string, current: string, next: string) {
  const user = await prisma.adminUser.findUnique({ where: { id } });
  if (!user || !await matchesPassword(user.passwordHash, current) || current === next) {
    await audit("PASSWORD_REJECTED", id);
    return false;
  }
  const passwordHash = await hashPassword(next);
  return prisma.$transaction(async tx => {
    await lockAdmin(tx, id);
    const [session] = await tx.$queryRaw<Session[]>`SELECT "adminId" FROM "AdminSession"
      WHERE "tokenHash" = ${digest(token)} AND "adminId" = ${id}
      AND "idleExpiresAt" > clock_timestamp() AND "expiresAt" > clock_timestamp() FOR UPDATE`;
    if (!session || (await tx.adminUser.updateMany({
      where: { id, passwordHash: user.passwordHash, role: "OWNER", isActive: true },
      data: { passwordHash },
    })).count !== 1) {
      await audit("PASSWORD_REJECTED", id, tx);
      return false;
    }
    await tx.$executeRaw`DELETE FROM "AdminSession" WHERE "adminId" = ${id}`;
    await audit("PASSWORD_CHANGED", id, tx);
    return true;
  });
}
