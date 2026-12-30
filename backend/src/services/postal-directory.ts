import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";

const label = z.string().trim().min(1).max(160);
const row = z.object({
  pincode: z.coerce.string().regex(/^[1-9][0-9]{5}$/),
  officename: label, district: label, statename: label,
});
type Office = { name: string; district: string; state: string };

export function indexOffices(records: unknown) {
  const index = new Map<string, Office[]>();
  for (const raw of z.array(z.unknown()).nonempty().parse(records)) {
    const { pincode, officename: name, district, statename: state } = row.parse(raw);
    const offices = index.get(pincode) ?? [];
    if (!offices.some(o => o.name === name && o.district === district && o.state === state))
      offices.push({ name, district, state });
    index.set(pincode, offices);
  }
  return index;
}

// A postal listing does not establish parcel eligibility or contractual zone.
let directory: ReturnType<typeof indexOffices> | undefined;
export function postalOffices(pin: string) {
  const path = process.env.POSTAL_DIRECTORY_FILE;
  if (!path) return undefined;
  if (!directory) {
    const bytes = readFileSync(path);
    if (createHash("sha256").update(bytes).digest("hex") !== process.env.POSTAL_DIRECTORY_SHA256)
      throw Error("Postal directory verification failed");
    directory = indexOffices(JSON.parse(bytes.toString("utf8")));
  }
  return directory.get(pin) ?? [];
}
