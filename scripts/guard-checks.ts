import {
  record,
  metadata,
  ratchet,
  assertionBaseline,
  type Metadata,
} from "./guard-metadata.js";
import { dirname, posix } from "node:path";
import {
  environmentKeys,
  identifiers,
  importsDescribeLive,
  importSpecifiers,
  responseAssertionCount,
} from "./guard-ast.js";

export type GuardSnapshot = {
  files: Record<string, string>;
  tracked: readonly string[];
  ratchetBase: string;
  responseBase: string | undefined;
  runtimeVersion: string;
  today: string;
};
export type GuardIssue = { check: number; path: string; reason: string };
const sourcePattern = /\.(?:[cm]?[jt]s|tsx)$/;
const tiers = /\.(?:unit|db|e2e|slow|scenario|live)\.test\.(?:[cm]?[jt]s|tsx)$/;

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
    const prior = base.get(bucket);
    if (!prior)
      issues.push(
        issue(
          2,
          "tooling/legacy-files.json",
          "ratchet bucket may not be added",
        ),
      );
    for (const path of paths) {
      if (!prior?.includes(path))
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

const ranks: Record<string, number> = {
  contracts: 0,
  platform: 1,
  "control-db": 2,
  "tenant-db": 2,
  llm: 3,
  jobs: 4,
  memory: 5,
  suggest: 6,
};

function dependencies(pkg: r<Metadata>): string[] | undefined {
  const names: string[] = [];
  for (const key of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const value = pkg[key];
    if (value === undefined) continue;
    if (
      !record(value) ||
      !Object.values(value).every((version) => typeof version === "string")
    )
      return undefined;
    names.push(...Object.keys(value));
  }
  return names;
}

function layerAllows(owner: string, dependency: string): boolean {
  const name = dependency.replace(/^@telephone\//, "");
  if (owner === "apps/notification-relay")
    return name === "contracts" || name === "platform";
  const ownerRank = owner.startsWith("apps/")
    ? 7
    : ranks[owner.slice("packages/".length)];
  const dependencyRank = ranks[name];
  return (
    ownerRank !== undefined &&
    dependencyRank !== undefined &&
    dependencyRank < ownerRank
  );
}

function packageImports(
  input: r<GuardSnapshot>,
  owner: string,
  declared: r<readonly string[]>,
): GuardIssue[] {
  const issues: GuardIssue[] = [];
  for (const [path, source] of Object.entries(input.files)) {
    if (!path.startsWith(`${owner}/`) || !sourcePattern.test(path)) continue;
    for (const imported of importSpecifiers(path, source)) {
      const resolved = imported.startsWith(".")
        ? posix.normalize(posix.join(dirname(path), imported))
        : imported;
      if (
        resolved.startsWith("legacy/") ||
        imported.startsWith("@telephone/legacy-")
      )
        issues.push(issue(5, path, "legacy imports are forbidden"));
      if (
        imported.startsWith("@telephone/") &&
        !declared.includes(imported.split("/").slice(0, 2).join("/"))
      )
        issues.push(issue(5, path, "workspace import must be declared"));
    }
  }
  return issues;
}

export function checkPackageBoundaries(input: r<GuardSnapshot>): GuardIssue[] {
  const issues: GuardIssue[] = [];
  const owners = new Set(
    Object.keys(input.files).flatMap((path) => {
      const match = /^(packages|apps)\/([^/]+)\//.exec(path);
      return match ? [match[0].slice(0, -1)] : [];
    }),
  );
  for (const owner of owners)
    if (input.files[`${owner}/package.json`] === undefined)
      issues.push(
        issue(5, owner, "package source requires its own tracked package.json"),
      );
  for (const [manifest, text] of Object.entries(input.files)) {
    if (!/^(?:packages|apps)\/[^/]+\/package\.json$/.test(manifest)) continue;
    const pkg = metadata(text);
    const declared = record(pkg) ? dependencies(pkg) : undefined;
    if (!declared) {
      issues.push(issue(5, manifest, "invalid package metadata"));
      continue;
    }
    const owner = dirname(manifest);
    for (const dependency of declared.filter((name) =>
      name.startsWith("@telephone/"),
    )) {
      if (!layerAllows(owner, dependency))
        issues.push(
          issue(5, manifest, "workspace dependency violates layering"),
        );
    }
    issues.push(...packageImports(input, owner, declared));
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
      path !== "packages/contracts/src/terminal-binding.ts" &&
      (text.includes(budget.token) ||
        text.toLowerCase().includes(budget.phrase))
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
      path.startsWith("messenger/src/") &&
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
      !/^apps\/[^/]+\/src\/env\.ts$/.test(path)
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
  const current =
    currentText === undefined
      ? new Map<string, number>()
      : assertionBaseline(currentText);
  const base =
    input.responseBase === undefined
      ? new Map<string, number>()
      : assertionBaseline(input.responseBase);
  if (!current || !base)
    return [issue(9, path, "invalid response assertion baseline")];
  const issues: GuardIssue[] = [];
  if (input.responseBase === undefined && currentText !== undefined)
    issues.push(issue(9, path, "baseline may not be added"));
  for (const [file, count] of current) {
    if (count > (base.get(file) ?? -1))
      issues.push(issue(9, path, "baseline keys and counts may not grow"));
    if (!input.tracked.includes(file))
      issues.push(issue(9, file, "baseline file must exist and be tracked"));
  }
  for (const [file, text] of Object.entries(input.files)) {
    if (
      /^messenger\/src\/.+\.tsx?$/.test(file) &&
      responseAssertionCount(file, text) > (current.get(file) ?? 0)
    )
      issues.push(
        issue(9, file, "response assertion count exceeds the baseline"),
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
];
