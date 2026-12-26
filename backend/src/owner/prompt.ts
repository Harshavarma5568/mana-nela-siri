import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { ProvisionError } from "./provision.js";

export async function readOwner(input: NodeJS.ReadableStream, output: NodeJS.WritableStream) {
  const hidden = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const terminal = createInterface({ input, output: hidden, terminal: true, historySize: 0, crlfDelay: Infinity });
  // A closed console or Ctrl+C must settle a pending question and restore terminal mode.
  const cancelled = new AbortController();
  const cancel = () => cancelled.abort();
  terminal.once("SIGINT", cancel);
  terminal.once("close", cancel);
  const ask = (prompt: string) => {
    output.write(prompt);
    return terminal.question("", { signal: cancelled.signal });
  };
  try {
    const name = await ask("Owner name (hidden): ");
    const email = await ask("\nOwner email (hidden): ");
    const password = await ask("\nNew password (hidden): ");
    if (password !== await ask("\nRepeat password (hidden): "))
      throw new ProvisionError("mismatch");
    const confirmation = await ask("\nType CREATE to provision the first owner: ");
    if (confirmation.trim() !== "CREATE") throw new ProvisionError("confirmation");
    return { name, email, password };
  } finally {
    terminal.close();
  }
}
