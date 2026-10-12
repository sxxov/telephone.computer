import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/** Empties the scratch directory (C103 app clear); returns how many entries it removed. */
export async function clearScratch(directory: string): Promise<number> {
  const entries = await readdir(directory);
  await Promise.all(
    entries.map((entry) =>
      rm(join(directory, entry), { recursive: true, force: true }),
    ),
  );
  return entries.length;
}
