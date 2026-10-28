import { join } from "node:path";
import { toolEnv } from "../config";
import { confirmed, execute, parseOptions, usageError, type Ctx } from "../cli";

const COMMIT = /^[0-9a-f]{7,40}$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * `tc merge <commit> <label> [--rerun-alone]`: the scratch merge-card steps. A temporary worktree at the commit, the
 * full gate after a rebase onto main, a stop unless the gate's last line is exactly GATE_OK, the trailer rewrite, a
 * fast-forward of main. Prints MERGED <head> or STOP <reason>.
 */
export async function merge(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const parsed = parseOptions("merge", args, { bools: ["rerun-alone"] });
  const [commit, label] = parsed.positionals;
  if (commit === undefined || label === undefined)
    throw usageError(
      "merge",
      "pass <commit> <label> (the commit's hash, and a name for the temporary part/<label> worktree)",
    );
  if (!COMMIT.test(commit))
    throw usageError(
      "merge",
      `<commit> "${commit}" must be a commit hash (7-40 hex digits)`,
    );
  if (!LABEL.test(label))
    throw usageError(
      "merge",
      `<label> "${label}" must be letters, digits, . _ - only`,
    );
  const question = `Merge ${commit} into main (full gate, then a fast-forward)?`;
  if (!ctx.flags.dryRun && !(await confirmed(ctx, "merge", question))) {
    ctx.err("tc merge: not merged");
    return 1;
  }
  const env = {
    ...toolEnv(ctx.config),
    ...(parsed.bools.has("rerun-alone") ? { RERUN_ALONE: "1" } : {}),
  };
  return (
    await execute(ctx, {
      argv: ["bash", join(ctx.config.shDir, "merge.sh"), commit, label],
      env,
    })
  ).code;
}
