import { prisma } from "../config/prisma.js";
import { email, hashPassword, newPassword } from "./security.js";
import { audit } from "./service.js";
import { z } from "zod";

const messages = {
  interactive: "Run in an interactive terminal without arguments.",
  mismatch: "Passwords differ. Enter the same password twice.",
  confirmation: "Confirmation refused. Type CREATE in uppercase.",
  name: "Enter an owner name of 1 to 100 characters.",
  email: "Enter a valid email address of at most 254 characters.",
  password: "Use at least 15 characters, at most 256 UTF-16 units, no NUL and some non-whitespace.",
  invalid: "Invalid owner details. Re-enter all fields.",
  hashing: "Password hashing failed. Check the local Argon2 installation.",
  conflict: "An owner or matching account exists. Check account state.",
  database: "Database operation failed. Check connectivity, permissions and owner state.",
};

export class ProvisionError extends Error {
  constructor(reason: keyof typeof messages) {
    super(messages[reason]);
  }
}

export function provisionMessage(error: unknown) {
  return error instanceof ProvisionError ? error.message : "Provisioning failed. Check terminal and configuration.";
}

export async function provisionOwner(input: unknown) {
  const result = z.strictObject({
    name: z.string().trim().min(1).max(100), email, password: newPassword,
  }).safeParse(input);
  if (!result.success) {
    const field = result.error.issues[0].path[0];
    throw new ProvisionError(field === "name" || field === "email" || field === "password" ? field : "invalid");
  }
  const data = result.data;
  const passwordHash = await hashPassword(data.password).catch(() => {
    throw new ProvisionError("hashing");
  });
  await prisma.$transaction(async tx => {
    // Serialize concurrent bootstrap commands, including when the table is empty.
    await tx.$executeRaw`LOCK TABLE "AdminUser" IN SHARE ROW EXCLUSIVE MODE`;
    if (await tx.adminUser.findFirst({ where: { OR: [
      { role: "OWNER" }, { email: { equals: data.email, mode: "insensitive" } },
    ] }, select: { id: true } })) throw new ProvisionError("conflict");
    const user = await tx.adminUser.create({
      data: { name: data.name, email: data.email, passwordHash, role: "OWNER", isActive: true },
      select: { id: true },
    });
    await audit("PROVISIONED", user.id, tx);
  }).catch((error: unknown) => {
    if (error instanceof ProvisionError) throw error;
    throw new ProvisionError("database");
  });
}
