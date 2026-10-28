import { MAIN_METRO_PORT } from "../config";
import { parseOptions, usageError, type Ctx } from "../cli";
import { readState, writeState, type MetroEntry } from "../state";

async function waitGone(ctx: r<Ctx>, pid: number): Promise<boolean> {
  for (let i = 0; i < 20; i += 1) {
    if (!ctx.host.pidAlive(pid)) return true;
    await ctx.host.sleep(250);
  }
  return !ctx.host.pidAlive(pid);
}

function targets(
  ctx: r<Ctx>,
  target: string | undefined,
  metro: readonly MetroEntry[],
): MetroEntry[] {
  const started = metro.map((m) => `${m.port} (${m.worktree})`);
  if (target === undefined)
    throw usageError(
      "down",
      `pass a worktree or a port (started by tc up: ${started.join(", ") || "none"})`,
    );
  if (target === String(MAIN_METRO_PORT))
    throw usageError(
      "down",
      `${MAIN_METRO_PORT} is main's Metro; tc never stops it`,
    );
  // A relative path ("../telephone.computer-worktrees/UL-71") names the same worktree as its absolute record.
  const tail = target.replace(/^(\.\.?\/)+/, "").replace(/\/+$/, "");
  const found = metro.filter(
    (m) =>
      String(m.port) === target ||
      m.worktree === target ||
      m.worktree.endsWith(`/${tail}`),
  );
  if (found.length === 0)
    throw usageError(
      "down",
      `"${target}" was not started by tc up (tc stops only what it started, never by pattern); started: ${started.join(", ") || "none"}`,
    );
  return found;
}

/** Stops the Metros `tc up` recorded for a worktree or port: its process group, by pid. */
export async function down(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const parsed = parseOptions("down", args, {});
  const state = readState(ctx);
  const found = targets(ctx, parsed.positionals[0], state.metro);
  for (const entry of found) {
    if (ctx.flags.dryRun) {
      ctx.out(
        `would stop Metro ${entry.port} (pid ${entry.pid}, ${entry.worktree}) and forget it`,
      );
      continue;
    }
    ctx.host.signalGroup(entry.pid, "SIGTERM");
    if (!(await waitGone(ctx, entry.pid))) {
      ctx.host.signalGroup(entry.pid, "SIGKILL");
      await waitGone(ctx, entry.pid);
    }
    ctx.err(
      `tc down: stopped Metro ${entry.port} (pid ${entry.pid}, ${entry.worktree})`,
    );
  }
  if (!ctx.flags.dryRun)
    writeState(ctx, { metro: state.metro.filter((m) => !found.includes(m)) });
  return 0;
}
