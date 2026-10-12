import { readFileSync, renameSync, writeFileSync } from "node:fs";

/** A manual clock shared by test processes through one file: every reader sees the same time. */
export function createFileClock(path: string) {
  return {
    now: () => {
      const value = Number(readFileSync(path, "utf8"));
      if (!Number.isSafeInteger(value))
        throw new RangeError("Invalid file clock");
      return value;
    },
  };
}

export function setFileClock(path: string, ms: number): void {
  if (!Number.isSafeInteger(ms)) throw new RangeError("Invalid clock time");
  // Rename keeps readers from seeing a partly written value.
  writeFileSync(`${path}.next`, String(ms));
  renameSync(`${path}.next`, path);
}
