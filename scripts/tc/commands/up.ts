import { join } from "node:path";
import {
  MAIN_METRO_PORT,
  METRO_PORT_RANGE,
  METRO_UNSET,
  e2eFlags,
} from "../config";
import { oneOf, parseOptions, usageError, commandLine, type Ctx } from "../cli";
import type { RunSpec } from "../host";
import { readState, writeState } from "../state";
import { resolveWorktree } from "../worktree";

const WARM = ["android", "ios", "both"] as const;

/** The Metro port: the one asked for, or the first free one in the range that `tc up` has not handed out. */
async function pickPort(
  ctx: r<Ctx>,
  wanted: string | undefined,
  taken: readonly number[],
): Promise<number> {
  const { first, last } = METRO_PORT_RANGE;
  if (wanted !== undefined) {
    const port = Number(wanted);
    if (!Number.isInteger(port) || port < 1024 || port > 65534)
      throw usageError("up", `--port ${wanted} is not a port (1024-65534)`);
    if (port === MAIN_METRO_PORT)
      throw usageError("up", `${port} is main's Metro; pass another --port`);
    if (taken.includes(port) || !(await ctx.host.portFree(port)))
      throw usageError("up", `port ${port} is in use; pass another --port`);
    return port;
  }
  for (let port = first; port <= last; port += 1) {
    if (!taken.includes(port) && (await ctx.host.portFree(port))) return port;
  }
  throw usageError("up", `no free port in ${first}-${last}; pass --port`);
}

function metroSpec(worktree: string, port: number): RunSpec {
  return {
    argv: ["bunx", "expo", "start", "--port", String(port), "--dev-client"],
    cwd: join(worktree, "packages/client/messenger"),
    env: {
      ...e2eFlags(),
      RCT_METRO_PORT: String(port),
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      TMPDIR: join(worktree, ".build/metro-tmp"),
    },
    unsetEnv: METRO_UNSET,
  };
}

function bundleUrl(ctx: r<Ctx>, port: number, platform: string): string {
  const query =
    `platform=${platform}&dev=true&hot=false&lazy=true&transform.engine=hermes` +
    "&transform.bytecode=1&transform.routerRoot=app&unstable_transformProfile=hermes-stable";
  return `http://127.0.0.1:${port}/${ctx.config.metro.bundlePath}?${query}`;
}

async function waitRunning(ctx: r<Ctx>, port: number, pid: number) {
  const deadline = ctx.host.now() + ctx.config.metro.readyMs;
  while (ctx.host.now() < deadline) {
    const status = await ctx.host.fetchText(
      `http://127.0.0.1:${port}/status`,
      2000,
    );
    if (status?.includes("running")) return true;
    if (!ctx.host.pidAlive(pid)) return false;
    await ctx.host.sleep(1000);
  }
  return false;
}

async function stopFailed(ctx: r<Ctx>, pid: number, log: string, why: string) {
  ctx.host.signalGroup(pid, "SIGTERM");
  const state = readState(ctx);
  writeState(ctx, { metro: state.metro.filter((m) => m.pid !== pid) });
  return usageError("up", `${why}; see ${log}`);
}

export async function up(
  ctx: r<Ctx>,
  args: readonly string[],
): Promise<number> {
  const parsed = parseOptions("up", args, {
    values: ["port", "platform"],
    bools: ["no-warm"],
  });
  const worktree = resolveWorktree(ctx, "up", parsed.positionals[0]);
  const warm = oneOf(
    "up",
    "--platform",
    parsed.values.get("platform") ?? "both",
    WARM,
  );
  if (!ctx.host.exists(join(worktree, "node_modules")))
    throw usageError(
      "up",
      `${worktree} has no node_modules; run bun install there first`,
    );
  const state = readState(ctx);
  const port = await pickPort(
    ctx,
    parsed.values.get("port"),
    state.metro.map((m) => m.port),
  );
  const spec = metroSpec(worktree, port);
  const log = join(worktree, `.build/tc-metro-${port}.log`);
  if (ctx.flags.dryRun) {
    ctx.out(`would start Metro on port ${port}: ${commandLine(spec)} > ${log}`);
    ctx.out(
      `would wait for /status, then ${parsed.bools.has("no-warm") ? "skip warming (--no-warm)" : `warm the bundle for ${warm === "both" ? "android and ios" : warm}`}`,
    );
    ctx.out(`would print: export REC_METRO=${port}`);
    return 0;
  }
  if (ctx.flags.verbose) ctx.err(`$ ${commandLine(spec, true)} > ${log}`);
  ctx.host.mkdirp(join(worktree, ".build/metro-tmp"));
  const pid = ctx.host.spawnDetached(spec, log);
  writeState(ctx, {
    metro: [
      ...state.metro,
      { port, pid, worktree, log, startedAt: new Date().toISOString() },
    ],
  });
  ctx.err(
    `tc up: Metro for ${worktree} on port ${port} (pid ${pid}), log ${log}`,
  );
  if (!(await waitRunning(ctx, port, pid)))
    throw await stopFailed(ctx, pid, log, `Metro on ${port} did not come up`);
  if (!parsed.bools.has("no-warm")) {
    for (const platform of warm === "both" ? ["android", "ios"] : [warm]) {
      const t0 = ctx.host.now();
      const body = await ctx.host.fetchText(
        bundleUrl(ctx, port, platform),
        ctx.config.metro.warmMs,
      );
      if (body === undefined)
        throw await stopFailed(
          ctx,
          pid,
          log,
          `the ${platform} bundle did not build in ${ctx.config.metro.warmMs / 1000} s`,
        );
      ctx.err(
        `tc up: warmed the ${platform} bundle in ${Math.round((ctx.host.now() - t0) / 1000)} s`,
      );
    }
  }
  ctx.out(`export REC_METRO=${port}`);
  return 0;
}
