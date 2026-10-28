import { join } from "node:path";
import { STACK_PORTS } from "../config";
import {
  commandLine,
  passOne,
  parseOptions,
  usageError,
  type Ctx,
} from "../cli";
import type { RunSpec } from "../host";

function recordedPid(ctx: r<Ctx>): number | undefined {
  const pid = Number(ctx.host.readText(ctx.config.stack.pidFile)?.trim());
  return Number.isInteger(pid) && pid > 0 && ctx.host.pidAlive(pid)
    ? pid
    : undefined;
}

async function listening(ctx: r<Ctx>): Promise<number[]> {
  const open: number[] = [];
  for (const port of Object.values(STACK_PORTS))
    if (!(await ctx.host.portFree(port))) open.push(port);
  return open;
}

async function status(ctx: r<Ctx>): Promise<number> {
  const pid = recordedPid(ctx);
  const open = await listening(ctx);
  const ports = `${STACK_PORTS.api}-${STACK_PORTS.signIn}`;
  if (open.length === 0) {
    ctx.out(`stack: not running (ports ${ports} are free)`);
    return 1;
  }
  const who =
    pid === undefined
      ? "not started by tc (no live pid file)"
      : `started by tc, pid ${pid}`;
  ctx.out(`stack: running, listening on ${open.join(", ")}; ${who}`);
  return 0;
}

async function waitReady(ctx: r<Ctx>): Promise<boolean> {
  const deadline = ctx.host.now() + ctx.config.stack.readyMs;
  while (ctx.host.now() < deadline) {
    if (
      ctx.host.readText(ctx.config.stack.logFile)?.includes("mobile_e2e.ready")
    )
      return true;
    await ctx.host.sleep(1000);
  }
  return false;
}

async function start(ctx: r<Ctx>): Promise<number> {
  const open = await listening(ctx);
  const pid = recordedPid(ctx);
  if (pid !== undefined || open.length > 0)
    throw usageError(
      "stack up",
      `the stack is already running (${pid === undefined ? "ports " + open.join(", ") + " answer" : "pid " + pid}); tc stack never restarts it. The re-seed on restart signs the test devices out, so stop it yourself when you mean to`,
    );
  const spec: RunSpec = {
    argv: [
      "bun",
      "--no-env-file",
      "scripts/mobile-e2e-stack.ts",
      "--port",
      String(STACK_PORTS.api),
    ],
    cwd: ctx.config.mainRoot,
  };
  const { pidFile, logFile } = ctx.config.stack;
  if (ctx.flags.dryRun) {
    ctx.out(
      `would start the e2e stack from ${spec.cwd}: ${spec.argv.join(" ")} > ${logFile} (pid in ${pidFile})`,
    );
    return 0;
  }
  if (ctx.flags.verbose) ctx.err(`$ ${commandLine(spec, true)} > ${logFile}`);
  ctx.host.remove(logFile);
  const started = ctx.host.spawnDetached(spec, logFile);
  ctx.host.writeText(pidFile, `${started}\n`);
  ctx.err(`tc stack up: started pid ${started}, log ${logFile}`);
  if (!(await waitReady(ctx))) {
    ctx.host.signalGroup(started, "SIGTERM");
    ctx.host.remove(pidFile);
    throw usageError(
      "stack up",
      `the stack was not ready in ${ctx.config.stack.readyMs / 1000} s; see ${join(logFile)}`,
    );
  }
  ctx.out(
    `stack: ready on ${STACK_PORTS.api}-${STACK_PORTS.signIn} (pid ${started}, log ${logFile})`,
  );
  return 0;
}

/** `tc stack up|status`: the e2e stack on 8797-8799 as a background process with a pid file. */
export function stack(ctx: r<Ctx>, args: readonly string[]): Promise<number> {
  const parsed = parseOptions("stack", args, {});
  const sub = parsed.positionals[0];
  if (sub === "status") return status(ctx);
  if (sub === "up") return start(ctx);
  return Promise.reject(passOne("stack", "a subcommand", ["up", "status"]));
}
