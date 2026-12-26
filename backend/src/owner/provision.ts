import { prisma } from "../config/prisma.js";
import { email, hashPassword } from "./security.js";
import { audit } from "./service.js";
import { z } from "zod";

export async function provisionOwner(input: unknown) {
  const data = z.strictObject({
    name: z.string().trim().min(1).max(100), email, password: z.string(),
  }).parse(input);
  const passwordHash = await hashPassword(data.password);
  await prisma.$transaction(async tx => {
    // Serialize concurrent bootstrap commands, including when the table is empty.
    await tx.$executeRaw`LOCK TABLE "AdminUser" IN SHARE ROW EXCLUSIVE MODE`;
    if (await tx.adminUser.findFirst({ where: { OR: [
      { role: "OWNER" }, { email: { equals: data.email, mode: "insensitive" } },
    ] }, select: { id: true } })) throw new Error("Owner or account already exists.");
    const user = await tx.adminUser.create({
      data: { name: data.name, email: data.email, passwordHash, role: "OWNER", isActive: true },
      select: { id: true },
    });
    await audit("PROVISIONED", user.id, tx);
  });
}
