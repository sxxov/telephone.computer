import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { AppError } from "@server/common/platform/errors";

function git(root: string, args: readonly string[]): string[] {
  try {
    return execFileSync("git", [...args], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
      .split("\0")
      .filter(Boolean);
  } catch (cause) {
    throw new AppError("affected_git_failed", { cause });
  }
}

/** The files changed since `base` (its merge base with HEAD), plus staged, unstaged and new files; deletions included. */
export function changedFiles(root: string, base: string): string[] {
  const committed = git(root, [
    "diff",
    "--name-only",
    "-z",
    "--no-renames",
    `${base}...HEAD`,
  ]);
  const working = git(root, [
    "diff",
    "--name-only",
    "-z",
    "--no-renames",
    "HEAD",
  ]);
  const added = git(root, ["ls-files", "-z", "--others", "--exclude-standard"]);
  return [...new Set([...committed, ...working, ...added])].sort();
}

/** Every file of the repo that exists on disk (tracked or new, not ignored), minus the documents. */
export function repoFiles(root: string): string[] {
  return git(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ])
    .filter((path) => !path.startsWith("docs/") && existsSync(join(root, path)))
    .sort();
}
