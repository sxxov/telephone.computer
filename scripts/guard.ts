import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { guardChecks, type GuardSnapshot } from "./guard-checks.js";

export {
  checkBunVersion,
  checkRatchet,
  checkPortableTestPaths,
  checkTestTiers,
  checkPackageBoundaries,
  checkBannedPatterns,
  checkEnvironmentKeys,
  checkQuarantine,
  checkResponseAssertions,
  checkSuppressions,
} from "./guard-checks.js";
export type { GuardSnapshot, GuardIssue } from "./guard-checks.js";

function git(root: string, args: r<readonly string[]>): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function committedFile(
  root: string,
  revision: string,
  path: string,
): string | undefined {
  const commit = git(root, [
    "rev-parse",
    "--verify",
    `${revision}^{commit}`,
  ]).trim();
  const entry = git(root, ["ls-tree", "-z", commit, "--", path]);
  if (entry === "") return undefined;
  return git(root, ["show", `${commit}:${path}`]);
}

function snapshotFile(path: string): boolean {
  if (path.split("/").includes(".claude")) return false;
  if (
    [
      "package.json",
      ".env.example",
      "tooling/legacy-files.json",
      "tooling/response-assert-baseline.json",
      "eslint-suppressions.json",
      "tests/quarantine.json",
    ].includes(path)
  )
    return true;
  if (/^packages\/[^/]+\/[^/]+\/package\.json$/.test(path)) return true;
  if (/^(?:legacy\/)?tests\/.+\.json$/.test(path)) return true;
  if (/^legacy\/packages\/(?:control|ingest)\/src\/config\.ts$/.test(path))
    return true;
  if (/\.test\.(?:[cm]?[jt]s|tsx)$/.test(path)) return true;
  return (
    (!path.startsWith("legacy/") && /\.(?:[cm]?[jt]s|tsx)$/.test(path)) ||
    /^legacy\/tests\/.+\.(?:[cm]?[jt]s|tsx)$/.test(path)
  );
}

export function loadGuardSnapshot(
  root: string,
  base: string,
  runtimeVersion: string,
  today: string,
): GuardSnapshot {
  const tracked = git(root, ["ls-files", "-z"]).split("\0").filter(Boolean);
  const files: Record<string, string> = {};
  for (const path of tracked)
    if (snapshotFile(path))
      files[path] = readFileSync(resolve(root, path), "utf8");
  const ratchetBase = committedFile(root, base, "tooling/legacy-files.json");
  if (ratchetBase === undefined)
    throw new Error("Comparison revision lacks the legacy ratchet");
  const responseBase = committedFile(
    root,
    base,
    "tooling/response-assert-baseline.json",
  );
  const suppressionsBase = committedFile(
    root,
    base,
    "eslint-suppressions.json",
  );
  const changes = git(root, ["diff", "-M", "--name-status", "-z", base]).split(
    "\0",
  );
  const renames = new Map<string, string>();
  for (let offset = 0; offset < changes.length; offset += 1) {
    const status = changes[offset];
    if (!status) continue;
    const from = changes[offset + 1];
    if (status.startsWith("R") || status.startsWith("C")) {
      const to = changes[offset + 2];
      if (status.startsWith("R") && from && to) renames.set(from, to);
      offset += 2;
    } else offset += 1;
  }
  return {
    files,
    tracked,
    ratchetBase,
    renames,
    responseBase,
    suppressionsBase,
    runtimeVersion,
    today,
  };
}

if (import.meta.main) {
  const snapshot = loadGuardSnapshot(
    process.cwd(),
    process.env.RATCHET_BASE ?? "HEAD",
    Bun.version,
    new Date().toISOString().slice(0, 10),
  );
  const issues = guardChecks.flatMap((check) => check(snapshot));
  for (const { check, path, reason } of issues)
    process.stderr.write(`guard ${check}: ${path}: ${reason}\n`);
  if (issues.length === 0)
    process.stdout.write("Repository guard: 10 checks passed\n");
  process.exitCode = issues.length === 0 ? 0 : 1;
}
