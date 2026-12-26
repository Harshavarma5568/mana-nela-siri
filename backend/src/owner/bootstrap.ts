import { prisma } from "../config/prisma.js";
import { readOwner } from "./prompt.js";
import { provisionOwner, ProvisionError, provisionMessage } from "./provision.js";

try {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2)
    throw new ProvisionError("interactive");
  await provisionOwner(await readOwner(process.stdin, process.stdout));
  process.stdout.write("\nOwner provisioned.\n");
} catch (error) {
  process.stderr.write("\n" + provisionMessage(error) + "\n");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
