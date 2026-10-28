import { join } from "node:path";
import { toolEnv } from "../config";
import { execute, parseOptions, usageError, type Ctx } from "../cli";
import { resolveWorktree } from "../worktree";

function hasScript(ctx: r<Ctx>, worktree: string, script: string): boolean {
  const text = ctx.host.readText(join(worktree, "package.json"));
  if (text === undefined) return false;
  try {
    const scripts: unknown = (JSON.parse(text) as { scripts?: unknown })
      .scripts;
    return typeof scripts === "object" && scripts !== null && script in scripts;
  } catch (error) {
    throw usageError(
      "gate",
      `${worktree}/package.json is not JSON (${String(error)})`,
    );
  }
}

/**
 * `tc gate [--affected | --full [--rebase]] [<worktree>]`. --affected (the default) runs `bun run test:affected` where the
 * tree has it (AX-01); --full is the scratch gate3: the static checks and every messenger, contracts and snapshot test file.
 */
export async function gate(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const parsed = parseOptions("gate", args, {
    bools: ["affected", "full", "rebase"],
  });
  if (parsed.bools.has("affected") && parsed.bools.has("full"))
    throw usageError("gate", "pass --affected or --full, not both");
  const full = parsed.bools.has("full");
  if (parsed.bools.has("rebase") && !full)
    throw usageError(
      "gate",
      "--rebase goes with --full (the merge gate rebases onto main and installs first)",
    );
  const worktree = resolveWorktree(ctx, "gate", parsed.positionals[0] ?? ".");
  if (full) {
    const argv = [
      "bash",
      join(ctx.config.shDir, "gate.sh"),
      worktree,
      ...(parsed.bools.has("rebase") ? ["--rebase"] : []),
    ];
    return (await execute(ctx, { argv, env: toolEnv(ctx.config) })).code;
  }
  if (!hasScript(ctx, worktree, "test:affected")) {
    ctx.err(
      `tc gate --affected: ${worktree} has no test:affected script yet (AX-01 adds it). Pass --full for the whole gate, ` +
        "or run the covering tests by hand: bun --no-env-file test <files> and the static checks.",
    );
    return 2;
  }
  return (
    await execute(ctx, { argv: ["bun", "run", "test:affected"], cwd: worktree })
  ).code;
}
