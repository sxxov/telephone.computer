import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { availableParallelism } from "node:os";
import { type } from "arktype";
import { AppError } from "@telephone/platform/errors";

const tiers = ["unit", "db", "e2e", "slow", "scenario", "live"] as const;
const defaultTiers = ["unit", "db", "e2e"];
const Quarantine = type({
  file: "string",
  until: "string",
  owner: "string",
  reason: "string",
}).array();
const Exclusive = type({ "[string]": "string" });

export interface TestFile {
  path: string;
  exclusiveReason: string | undefined;
}

function selectedTiers(selection: string): string[] {
  if (selection === "default") return defaultTiers;
  if (selection === "all") return [...defaultTiers, "slow"];
  if (tiers.some((tier) => tier === selection)) return [selection];
  throw new Error(
    "Usage: bun scripts/test.ts <default|all|unit|db|e2e|slow|scenario|live>",
  );
}

export function workerCount(override: string | undefined): number {
  // Four workers on twelve available CPUs passed three full default batches.
  if (override === undefined)
    return Math.max(1, Math.floor(availableParallelism() / 3));
  const count = Number(override);
  if (!/^[1-9]\d*$/.test(override) || !Number.isSafeInteger(count)) {
    throw new Error("TELEPHONE_TEST_WORKERS must be a positive integer");
  }
  return count;
}

async function metadata(directory: string): Promise<{
  quarantine: typeof Quarantine.infer;
  exclusive: typeof Exclusive.infer;
}> {
  const [quarantineText, exclusiveText] = await Promise.all([
    readFile(join(directory, "tests/quarantine.json"), "utf8"),
    readFile(join(directory, "tests/exclusive.json"), "utf8"),
  ]);
  const quarantine = Quarantine(JSON.parse(quarantineText));
  const exclusive = Exclusive(JSON.parse(exclusiveText));
  if (quarantine instanceof type.errors || exclusive instanceof type.errors) {
    throw new Error("Invalid test selection metadata");
  }
  for (const reason of Object.values(exclusive)) {
    if (reason.trim() === "" || /[\r\n]/.test(reason)) {
      throw new Error("Exclusive test reasons must be nonempty single lines");
    }
  }
  return { quarantine, exclusive };
}

function repositoryFiles(directory: string): string[] {
  try {
    const result = execFileSync(
      "git",
      [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        "tests/",
        "legacy/tests/",
        "packages/",
        "apps/",
        "messenger/",
      ],
      { cwd: directory, encoding: "utf8" },
    );
    return [...new Set(result.split("\0").filter(Boolean))].sort();
  } catch (cause) {
    throw new AppError("test_file_discovery_failed", { cause });
  }
}

export async function selectFiles(
  directory: string,
  selection: string,
): Promise<TestFile[]> {
  const selected = selectedTiers(selection);
  const { quarantine, exclusive } = await metadata(directory);
  const files = repositoryFiles(directory);
  const testFiles = files.filter((path) =>
    /\.(?:unit|db|e2e|slow|scenario|live)\.test\.(?:[cm]?[jt]s|tsx)$/.test(
      path,
    ),
  );
  for (const path of Object.keys(exclusive)) {
    if (!testFiles.includes(path))
      throw new Error("Exclusive entry must name an existing test file");
  }
  const ignored = quarantine.map((entry) => new Bun.Glob(entry.file));
  return testFiles
    .filter(
      (path) =>
        selected.some((tier) => path.includes(`.${tier}.test.`)) &&
        !ignored.some((glob) => glob.match(path)),
    )
    .map((path) => ({ path, exclusiveReason: exclusive[path] }));
}
