import { join } from "node:path";
import { toolEnv } from "../config";
import { confirmed, execute, parseOptions, usageError, type Ctx } from "../cli";

/** `tc prune`: removes capture frames and videos that are done with (the scratch prune-captures steps). */
export async function prune(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  parseOptions("prune", args, {});
  const script = join(ctx.config.shDir, "prune.sh");
  const env = toolEnv(ctx.config);
  // The listing only reads, so it runs even under --dry-run: that is what the dry run shows.
  const listed = await ctx.host.run({
    argv: ["bash", script, "--dry-run"],
    env,
  });
  if (ctx.flags.dryRun || listed.code !== 0) return listed.code;
  if (
    !(await confirmed(
      ctx,
      "prune",
      "Remove the frames and videos listed above?",
    ))
  ) {
    ctx.err("tc prune: nothing removed");
    return 0;
  }
  return (await execute(ctx, { argv: ["bash", script], env })).code;
}

/** `tc backlog`: collects every verdict's Minor (backlog) section into design-review/minor-backlog.md. */
export async function backlog(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const parsed = parseOptions("backlog", args, {});
  if (parsed.positionals.length > 0)
    throw usageError("backlog", "takes no arguments");
  return (
    await execute(ctx, {
      argv: ["bash", join(ctx.config.shDir, "backlog.sh")],
      env: toolEnv(ctx.config),
    })
  ).code;
}
