import { buildConfig, type TcConfig } from "../../scripts/tc/config";
import type { Ctx, Flags } from "../../scripts/tc/cli";
import type { Host, RunResult, RunSpec } from "../../scripts/tc/host";
import { main } from "../../scripts/tc/main";

/** The checkouts a fake machine has: main, and worktrees beside it. */
export const FAKE_MAIN = "/work/telephone.computer";
export const FAKE_TREES = "/work/telephone.computer-worktrees";

export interface FakeOptions {
  files?: Record<string, string>;
  /** Directories that exist (a file's folders exist already). */
  dirs?: string[];
  busyPorts?: number[];
  /** What a process run prints and returns; the default is exit 0 with no output. */
  run?: (spec: r<RunSpec>) => RunResult;
  /** Answers to a URL (a GET); a URL it does not know does not answer. */
  fetch?: (url: string) => string | undefined;
  /** pids that are alive and ignore SIGTERM. */
  stubborn?: number[];
  answers?: boolean[];
  /** What a spawned process has written to its log by the time anyone reads it. */
  logText?: string;
  /** The pid the next spawn returns. */
  nextPid?: number;
}

export interface FakeHost extends Host {
  /** Everything that touched the machine, in order, one line each. */
  calls: string[];
  runs: RunSpec[];
  spawns: RunSpec[];
  files: Map<string, string>;
  alive: Set<number>;
  asked: string[];
}

export function fakeHost(options: r<FakeOptions> = {}): FakeHost {
  const files = new Map(Object.entries(options.files ?? {}));
  const dirs = new Set(options.dirs ?? []);
  const alive = new Set<number>(options.stubborn ?? []);
  const answers = [...(options.answers ?? [])];
  let pid = options.nextPid ?? 4000;
  let clock = 0;
  const host: FakeHost = {
    calls: [],
    runs: [],
    spawns: [],
    files,
    alive,
    asked: [],
    run(spec) {
      host.calls.push(`run ${spec.argv.join(" ")}`);
      host.runs.push(spec);
      return Promise.resolve(options.run?.(spec) ?? { code: 0, stdout: "" });
    },
    spawnDetached(spec, logFile) {
      pid += 1;
      host.calls.push(`spawn ${spec.argv.join(" ")} > ${logFile}`);
      host.spawns.push(spec);
      alive.add(pid);
      files.set(logFile, options.logText ?? "");
      return pid;
    },
    signalGroup(target, signal) {
      host.calls.push(`signal ${target} ${signal}`);
      if (signal === "SIGKILL" || !(options.stubborn ?? []).includes(target))
        alive.delete(target);
    },
    pidAlive: (target) => alive.has(target),
    portFree: (port) =>
      Promise.resolve(!(options.busyPorts ?? []).includes(port)),
    fetchText: (url) => Promise.resolve(options.fetch?.(url)),
    exists: (path) =>
      files.has(path) ||
      dirs.has(path) ||
      [...files.keys(), ...dirs].some((known) => known.startsWith(`${path}/`)),
    readText: (path) => files.get(path),
    writeText(path, text) {
      host.calls.push(`write ${path}`);
      files.set(path, text);
    },
    mkdirp: (path) => void dirs.add(path),
    remove(path) {
      host.calls.push(`remove ${path}`);
      files.delete(path);
    },
    listDir(path) {
      const names = [...files.keys(), ...dirs]
        .filter((known) => known.startsWith(`${path}/`))
        .map((known) => known.slice(path.length + 1).split("/")[0]!);
      return [...new Set(names)];
    },
    now: () => clock,
    sleep(ms) {
      clock += ms;
      return Promise.resolve();
    },
    ask(question) {
      host.asked.push(question);
      return Promise.resolve(answers.shift() ?? false);
    },
  };
  return host;
}

export interface TcResult {
  code: number;
  out: string[];
  err: string[];
  host: FakeHost;
  config: TcConfig;
}

/** Runs `tc <argv>` against a fake machine. */
export async function runTc(
  argv: readonly string[],
  options: r<
    FakeOptions & { tty?: boolean; env?: Record<string, string> }
  > = {},
): Promise<TcResult> {
  const host = fakeHost(options);
  const config = buildConfig(FAKE_MAIN, FAKE_MAIN, {});
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, (flags: r<Flags>): Ctx => ({
    host,
    config,
    flags: { ...flags },
    env: options.env ?? {},
    tty: options.tty ?? false,
    out: (line) => void out.push(line),
    err: (line) => void err.push(line),
  }));
  return { code, out, err, host, config };
}
