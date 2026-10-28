import { join } from "node:path";
import { toolEnv } from "../config";
import { execute, parseOptions, usageError, type Ctx } from "../cli";
import { resolveWorktree } from "../worktree";

/** The static checks of the gate (docs/agents/gate.md), run before the tests the change reaches. */
const STATIC_CHECKS: readonly (readonly string[])[] = [
  ["bun", "--no-env-file", "scripts/guard.ts"],
  ["bun", "run", "format:check"],
  ["bun", "run", "lint"],
  ["bun", "run", "typecheck"],
  ["bun", "run", "typecheck:mobile"],
  ["bun", "run", "knip"],
];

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
 * `tc gate [--affected | --full [--rebase]] [<worktree>]`. --affected (the default) is the per-commit gate (C149): the
 * static checks, then `bun run test:affected`; it prints GATE_OK or GATE_FAIL with what failed. --full is the merge gate:
 * the static checks and every messenger, contracts and snapshot test file.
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
  const failed: string[] = [];
  for (const argv of [...STATIC_CHECKS, ["bun", "run", "test:affected"]]) {
    const { code } = await execute(ctx, { argv, cwd: worktree });
    if (code !== 0) failed.push(argv.at(-1) ?? "");
  }
  ctx.out(failed.length === 0 ? "GATE_OK" : `GATE_FAIL (${failed.join(", ")})`);
  return failed.length === 0 ? 0 : 1;
}
