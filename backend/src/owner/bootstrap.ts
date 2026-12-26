import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { prisma } from "../config/prisma.js";
import { provisionOwner } from "./provision.js";

async function bootstrap() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2)
    throw new Error("Interactive use only.");
  const hidden = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const terminal = createInterface({ input: process.stdin, output: hidden, terminal: true, historySize: 0 });
  const ask = (prompt: string) => {
    process.stdout.write(prompt);
    return terminal.question("");
  };
  try {
    const name = await ask("Owner name (hidden): ");
    const email = await ask("\nOwner email (hidden): ");
    const password = await ask("\nNew password (hidden): ");
    if (password !== await ask("\nRepeat password (hidden): ") ||
        await ask("\nType CREATE to provision the first owner: ") !== "CREATE") throw new Error();
    await provisionOwner({ name, email, password });
    process.stdout.write("\nOwner provisioned.\n");
  } finally {
    terminal.close();
  }
}

try {
  await bootstrap();
} catch {
  process.stderr.write("\nProvisioning refused or failed. Check prerequisites and owner state.\n");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
