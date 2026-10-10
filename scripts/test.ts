import quarantine from "../tests/quarantine.json";
import { buildTestEnvironment, readDotenvKeys } from "./test-env.js";

const tier = process.argv[2];
if (
  tier === undefined ||
  !["unit", "db", "e2e", "scenario", "live"].includes(tier)
) {
  throw new Error("Usage: bun scripts/test.ts <unit|db|e2e|scenario|live>");
}
const args = [
  process.execPath,
  ...(tier === "live" ? [] : ["--no-env-file"]),
  "test",
  `.${tier}.test.`,
];
const entries: readonly { file: string }[] = quarantine;
for (const entry of entries) args.push("--path-ignore-patterns", entry.file);
const keys =
  tier === "live"
    ? []
    : await readDotenvKeys(
        process.cwd(),
        process.env.NODE_ENV ?? "development",
      );
const { env, removedKeys } = buildTestEnvironment(tier, process.env, keys);
if (tier !== "live") console.error(`dotenv keys removed: ${removedKeys}`);
const child = Bun.spawn(args, {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
  env,
});
process.exit(await child.exited);
