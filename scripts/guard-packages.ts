import { dirname, posix } from "node:path";
import { metadata, record, type Metadata } from "./guard-metadata.js";
import { importSpecifiers } from "./guard-ast.js";
import type { GuardIssue, GuardSnapshot } from "./guard-checks.js";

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
const sourcePattern = /\.(?:[cm]?[jt]s|tsx)$/;
const workspacePattern = /^@(common|server|client)\//;

function issue(path: string, reason: string): GuardIssue {
  return { check: 5, path, reason };
}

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

function packageAllows(owner: string, dependency: string): boolean {
  if (
    dependency.startsWith("@client/") ||
    (dependency.startsWith("@server/") && dependency !== "@server/common")
  )
    return false;
  if (owner.startsWith("packages/client/"))
    return dependency.startsWith("@common/");
  return (
    dependency === "@common/contracts" ||
    (owner.startsWith("packages/server/") && dependency === "@server/common")
  );
}

function moduleAllows(path: string, target: string): boolean {
  if (path.startsWith("packages/server/notification-relay/"))
    return target === "contracts" || target === "platform";
  if (path.startsWith("packages/common/contracts/"))
    return target === "contracts";
  if (!path.startsWith("packages/server/common/")) return true;
  const owner = path.split("/")[3];
  const ownerRank = owner === undefined ? undefined : ranks[owner];
  const targetRank = ranks[target];
  return (
    owner === target ||
    (ownerRank !== undefined &&
      targetRank !== undefined &&
      targetRank < ownerRank)
  );
}

type WorkspaceTarget = {
  name: string;
  module: string | undefined;
  relative: boolean;
};

function workspaceTarget(
  path: string,
  imported: string,
): WorkspaceTarget | undefined {
  const relative = imported.startsWith(".");
  const resolved = relative
    ? posix.normalize(posix.join(dirname(path), imported))
    : imported;
  const dependency = relative
    ? /^packages\/([^/]+)\/([^/]+)/.exec(resolved)?.slice(1).join("/")
    : workspacePattern.test(imported)
      ? imported.split("/").slice(0, 2).join("/")
      : undefined;
  if (dependency === undefined) return undefined;
  const name = relative ? `@${dependency}` : dependency;
  const module =
    name === "@common/contracts"
      ? "contracts"
      : name === "@server/common"
        ? relative
          ? resolved.split("/")[3]
          : imported.split("/")[2]
        : undefined;
  return { name, module, relative };
}

function importIssues(
  path: string,
  owner: string,
  declared: r<readonly string[]>,
  target: r<WorkspaceTarget>,
): GuardIssue[] {
  const issues: GuardIssue[] = [];
  const ownName = `@${owner.split("/").slice(1).join("/")}`;
  const { name, module, relative } = target;
  if (!relative && name !== ownName && !declared.includes(name))
    issues.push(issue(path, "workspace import must be declared"));
  if (!(relative && name === ownName) && !packageAllows(owner, name))
    issues.push(issue(path, "workspace import violates layering"));
  if (
    relative &&
    (name !== ownName ||
      (name === "@server/common" && module !== path.split("/")[3]))
  )
    issues.push(
      issue(
        path,
        "cross-package and cross-module imports require public named subpaths",
      ),
    );
  if (module !== undefined && !moduleAllows(path, module))
    issues.push(issue(path, "module import violates layering"));
  return issues;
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
      if (resolved.startsWith("legacy/") || imported.startsWith("legacy-"))
        issues.push(issue(path, "legacy imports are forbidden"));
      const target = workspaceTarget(path, imported);
      if (target) issues.push(...importIssues(path, owner, declared, target));
    }
  }
  return issues;
}

export function checkPackageBoundaries(input: r<GuardSnapshot>): GuardIssue[] {
  const issues: GuardIssue[] = [];
  const owners = new Set(
    Object.keys(input.files).flatMap((path) => {
      const match = /^packages\/[^/]+\/[^/]+\//.exec(path);
      return match ? [match[0].slice(0, -1)] : [];
    }),
  );
  for (const owner of owners)
    if (input.files[`${owner}/package.json`] === undefined)
      issues.push(
        issue(owner, "package source requires its own tracked package.json"),
      );
  for (const [manifest, text] of Object.entries(input.files)) {
    if (!/^packages\/[^/]+\/[^/]+\/package\.json$/.test(manifest)) continue;
    const pkg = metadata(text);
    const declared = record(pkg) ? dependencies(pkg) : undefined;
    if (!declared) {
      issues.push(issue(manifest, "invalid package metadata"));
      continue;
    }
    const owner = dirname(manifest);
    for (const dependency of declared.filter((name) =>
      workspacePattern.test(name),
    ))
      if (!packageAllows(owner, dependency))
        issues.push(issue(manifest, "workspace dependency violates layering"));
    issues.push(...packageImports(input, owner, declared));
  }
  return issues;
}
