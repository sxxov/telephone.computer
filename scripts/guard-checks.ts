import {
  record,
  metadata,
  ratchet,
  assertionBaseline,
  suppressions,
} from "./guard-metadata.js";
import { checkPackageBoundaries } from "./guard-packages.js";
export { checkPackageBoundaries } from "./guard-packages.js";
import {
  environmentKeys,
  identifiers,
  importsDescribeLive,
  responseAssertionCount,
} from "./guard-ast.js";

export type GuardSnapshot = {
  files: Record<string, string>;
  tracked: readonly string[];
  ratchetBase: string;
  renames: ReadonlyMap<string, string>;
  responseBase: string | undefined;
  suppressionsBase: string | undefined;
  runtimeVersion: string;
  today: string;
};
export type GuardIssue = { check: number; path: string; reason: string };
const sourcePattern = /\.(?:[cm]?[jt]s|tsx)$/;
const tiers = /\.(?:unit|db|e2e|scenario|live)\.test\.(?:[cm]?[jt]s|tsx)$/;

function issue(check: number, path: string, reason: string): GuardIssue {
  return { check, path, reason };
}

export function checkBunVersion(input: r<GuardSnapshot>): GuardIssue[] {
  const pkg = metadata(input.files["package.json"]);
  return record(pkg) && pkg.packageManager === `bun@${input.runtimeVersion}`
    ? []
    : [issue(1, "package.json", "packageManager must match Bun.version")];
}

export function checkRatchet(input: r<GuardSnapshot>): GuardIssue[] {
  const current = ratchet(input.files["tooling/legacy-files.json"]);
  const base = ratchet(input.ratchetBase);
  if (!current || !base)
    return [issue(2, "tooling/legacy-files.json", "invalid ratchet metadata")];
  const issues: GuardIssue[] = [];
  for (const [bucket, paths] of current) {
    const previous = base.get(bucket);
    const prior = previous?.map((path) => input.renames.get(path) ?? path);
    if (previous && paths.length > previous.length)
      issues.push(
        issue(2, "tooling/legacy-files.json", "ratchet counts may not grow"),
      );
    if (!prior)
      issues.push(
        issue(
          2,
          "tooling/legacy-files.json",
          "ratchet bucket may not be added",
        ),
      );
    for (const path of paths) {
      if (
        !prior?.includes(path) ||
        [...input.renames].some(
          ([from, to]) => to === path && !previous?.includes(from),
        )
      )
        issues.push(issue(2, path, "ratchet entry may not be added"));
      if (!input.tracked.includes(path))
        issues.push(issue(2, path, "ratchet file must exist and be tracked"));
    }
  }
  return issues;
}

export function checkPortableTestPaths(input: r<GuardSnapshot>): GuardIssue[] {
  // split so the guard does not match itself
  const forbidden = ["", "private", "tmp"].join("/");
  return Object.entries(input.files).flatMap(([path, text]) =>
    /^(?:legacy\/)?tests\//.test(path) &&
    (sourcePattern.test(path) || path.endsWith(".json")) &&
    text.includes(forbidden)
      ? [issue(3, path, "test path must use the shared temporary root")]
      : [],
  );
}

export function checkTestTiers(input: r<GuardSnapshot>): GuardIssue[] {
  const issues: GuardIssue[] = [];
  for (const [path, text] of Object.entries(input.files)) {
    if (!/\.test\.(?:[cm]?[jt]s|tsx)$/.test(path)) continue;
    if (!tiers.test(path))
      issues.push(issue(4, path, "test requires a tier suffix"));
    if (/\.live\.test\./.test(path) && !importsDescribeLive(path, text))
      issues.push(
        issue(4, path, "live test must import describeLive as a value"),
      );
  }
  return issues;
}

export function checkBannedPatterns(input: r<GuardSnapshot>): GuardIssue[] {
  // split so the guard does not match itself
  const budget = {
    token: ["over", "budget"].join("_"),
    phrase: ["exceeds", "budget"].join(" "),
  };
  // split so the guard does not match itself
  const names = [
    ["fix", "ture"].join(""),
    ["planned", "local"].join("_"),
    ["syn", "thetic"].join(""),
  ];
  // split so the guard does not match itself
  const labels = [
    ["Refresh", "sample"].join(" "),
    ["account", "window"].join(" "),
    ["page", "depth"].join(" "),
  ];
  const exempt = new Set(
    [
      ...(ratchet(input.files["tooling/legacy-files.json"])?.values() ?? []),
    ].flat(),
  );
  const issues: GuardIssue[] = [];
  for (const [path, text] of Object.entries(input.files)) {
    if (
      !sourcePattern.test(path) ||
      path.startsWith("legacy/") ||
      exempt.has(path)
    )
      continue;
    if (
      text.includes(budget.token) ||
      text.toLowerCase().includes(budget.phrase)
    )
      issues.push(issue(6, path, "terminal budget refusal text is forbidden"));
    if (
      /^(?:packages|apps)\//.test(path) &&
      /\.tsx?$/.test(path) &&
      identifiers(path, text).some((name) =>
        names.some((part) => name.toLowerCase().includes(part)),
      )
    )
      issues.push(issue(6, path, "production identifier names are forbidden"));
    if (
      path.startsWith("packages/client/messenger/src/") &&
      labels.some((label) => text.toLowerCase().includes(label.toLowerCase()))
    )
      issues.push(issue(6, path, "sampling UI text is forbidden"));
  }
  return issues;
}

export function checkEnvironmentKeys(input: r<GuardSnapshot>): GuardIssue[] {
  const example = input.files[".env.example"];
  if (example === undefined)
    return [issue(7, ".env.example", "environment example must exist")];
  const declared = new Set(
    example.split(/\r?\n/).flatMap((line) => {
      const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
      return match?.[1] ? [match[1]] : [];
    }),
  );
  const issues: GuardIssue[] = [];
  for (const [path, text] of Object.entries(input.files)) {
    if (
      !/^legacy\/packages\/(?:control|ingest)\/src\/config\.ts$/.test(path) &&
      !/^packages\/server\/[^/]+\/src\/env\.ts$/.test(path)
    )
      continue;
    const found = environmentKeys(path, text);
    if (found.invalid)
      issues.push(
        issue(7, path, "environment key access must be statically named"),
      );
    for (const key of found.keys)
      if (!declared.has(key))
        issues.push(
          issue(7, path, `environment example is missing key ${key}`),
        );
  }
  return issues;
}

function utcDate(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return undefined;
  const millis = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(millis) &&
    new Date(millis).toISOString().slice(0, 10) === value
    ? millis
    : undefined;
}

export function checkQuarantine(input: r<GuardSnapshot>): GuardIssue[] {
  const entries = metadata(input.files["tests/quarantine.json"]);
  const today = utcDate(input.today);
  if (!Array.isArray(entries) || today === undefined)
    return [
      issue(
        8,
        "tests/quarantine.json",
        "invalid quarantine metadata or UTC date",
      ),
    ];
  const issues: GuardIssue[] = [];
  for (const entry of entries) {
    if (!record(entry)) {
      issues.push(
        issue(8, "tests/quarantine.json", "quarantine entry must be an object"),
      );
      continue;
    }
    const until = utcDate(entry.until);
    const validStrings = [entry.file, entry.owner, entry.reason].every(
      (value) => typeof value === "string" && value.trim().length > 0,
    );
    if (
      !validStrings ||
      until === undefined ||
      until < today ||
      until > today + 14 * 86_400_000
    )
      issues.push(
        issue(
          8,
          "tests/quarantine.json",
          "quarantine entry requires owner, reason and a date within the UTC window",
        ),
      );
    if (typeof entry.file !== "string" || !input.tracked.includes(entry.file))
      issues.push(
        issue(
          8,
          "tests/quarantine.json",
          "quarantined file must exist and be tracked",
        ),
      );
  }
  return issues;
}

export function checkResponseAssertions(input: r<GuardSnapshot>): GuardIssue[] {
  const path = "tooling/response-assert-baseline.json";
  const currentText = input.files[path];
  const current = assertionBaseline(currentText);
  const base = assertionBaseline(input.responseBase, input.renames);
  if (!current || !base)
    return [issue(9, path, "invalid response assertion baseline")];
  const mappedBase = new Map(
    [...base].map(([file, count]) => [input.renames.get(file) ?? file, count]),
  );
  const issues: GuardIssue[] = [];
  if (input.responseBase === undefined && currentText !== undefined)
    issues.push(issue(9, path, "baseline may not be added"));
  for (const [file, count] of current) {
    if (
      count > (mappedBase.get(file) ?? -1) ||
      [...input.renames].some(([from, to]) => to === file && !base.has(from))
    )
      issues.push(issue(9, path, "baseline keys and counts may not grow"));
    if (!input.tracked.includes(file))
      issues.push(issue(9, file, "baseline file must exist and be tracked"));
  }
  for (const [file, text] of Object.entries(input.files)) {
    if (
      /^packages\/client\/messenger\/src\/.+\.tsx?$/.test(file) &&
      responseAssertionCount(file, text) > (current.get(file) ?? 0)
    )
      issues.push(
        issue(9, file, "response assertion count exceeds the baseline"),
      );
  }
  return issues;
}

export function checkSuppressions(input: r<GuardSnapshot>): GuardIssue[] {
  const path = "eslint-suppressions.json";
  const current = suppressions(input.files[path]);
  const base = suppressions(input.suppressionsBase, input.renames);
  if (!current || !base) return [issue(10, path, "invalid suppressions file")];
  // A tree whose base has no suppressions file is the one that introduces it.
  if (input.suppressionsBase === undefined) return [];
  const issues: GuardIssue[] = [];
  for (const [file, rules] of current)
    for (const [rule, count] of rules) {
      const before = base.get(file)?.get(rule) ?? 0;
      if (count > before)
        issues.push(
          issue(
            10,
            file,
            `${rule} suppressions may not grow: ${before} in the base, ${count} now; fix the violations instead`,
          ),
        );
    }
  return issues;
}

export const guardChecks = [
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
];
