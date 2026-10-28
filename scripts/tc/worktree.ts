import { isAbsolute, join } from "node:path";
import { passOne, usageError, type Ctx } from "./cli";

/** A worktree named by its folder under the worktrees directory, `main`, `.`, or a path. */
export function resolveWorktree(
  ctx: r<Ctx>,
  command: string,
  name: string | undefined,
): string {
  const { config, host } = ctx;
  const known = host
    .listDir(config.worktreesDir)
    .filter((entry) => !entry.startsWith("."))
    .sort();
  if (name === undefined)
    throw passOne(command, "<worktree>", ["main", ".", ...known]);
  let path = join(config.worktreesDir, name);
  if (name === ".") path = config.repoRoot;
  else if (name === "main") path = config.mainRoot;
  else if (isAbsolute(name)) path = name;
  if (!host.exists(path))
    throw usageError(
      command,
      `no worktree "${name}" (${path}); pass one of: main, ., ${known.join(", ")}, or a path`,
    );
  return path;
}
