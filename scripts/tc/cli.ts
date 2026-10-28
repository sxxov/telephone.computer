import type { TcConfig } from "./config";
import type { Host, RunResult, RunSpec } from "./host";

/** A command line the user can fix: printed as `tc <command>: …` and exits 2. */
export class UsageError extends Error {}

export interface Flags {
  dryRun: boolean;
  verbose: boolean;
  yes: boolean;
  help: boolean;
}

export interface Ctx {
  host: Host;
  config: TcConfig;
  flags: Flags;
  /** The caller's environment (a fake in tests). */
  env: Readonly<Record<string, string | undefined>>;
  /** stdin is a terminal: the only case where a command may ask. */
  tty: boolean;
  /** Results and the lines a caller may pipe (`export REC_METRO=…`). */
  out(line: string): void;
  /** Progress and diagnostics. */
  err(line: string): void;
}

export function usageError(command: string, message: string): UsageError {
  return new UsageError(`tc ${command}: ${message}`);
}

/** The message for a missing choice: what to pass and the options (never a prompt without a terminal). */
export function passOne(
  command: string,
  what: string,
  options: readonly string[],
): UsageError {
  return usageError(command, `pass ${what} (${options.join(" | ")})`);
}

const COMMON = new Map<string, keyof Flags>([
  ["--dry-run", "dryRun"],
  ["--verbose", "verbose"],
  ["--yes", "yes"],
  ["-y", "yes"],
  ["--help", "help"],
  ["-h", "help"],
]);

/** Takes the flags every command shares out of the arguments, wherever they stand. Stops at `--`. */
export function splitCommon(argv: readonly string[]): {
  flags: Flags;
  rest: string[];
} {
  const flags: Flags = {
    dryRun: false,
    verbose: false,
    yes: false,
    help: false,
  };
  const rest: string[] = [];
  let literal = false;
  for (const arg of argv) {
    const flag = literal ? undefined : COMMON.get(arg);
    if (arg === "--") literal = true;
    if (flag === undefined) rest.push(arg);
    else flags[flag] = true;
  }
  return { flags, rest };
}

export interface OptionSpec {
  bools?: readonly string[];
  values?: readonly string[];
}

export interface Parsed {
  bools: Set<string>;
  values: Map<string, string>;
  positionals: string[];
  /** Everything after a `--`. */
  after: string[];
}

/** Strict option parsing: an unknown option is a usage error that lists the known ones. */
export function parseOptions(
  command: string,
  args: readonly string[],
  spec: r<OptionSpec>,
): Parsed {
  const parsed: Parsed = {
    bools: new Set(),
    values: new Map(),
    positionals: [],
    after: [],
  };
  const known = [...(spec.bools ?? []), ...(spec.values ?? [])].map(
    (name) => `--${name}`,
  );
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--") {
      parsed.after = args.slice(i + 1);
      break;
    }
    if (!arg.startsWith("--")) {
      parsed.positionals.push(arg);
      continue;
    }
    const [flag, inline] = arg.slice(2).split(/=(.*)/s, 2) as [string, string?];
    if (spec.bools?.includes(flag)) parsed.bools.add(flag);
    else if (spec.values?.includes(flag)) {
      const value = inline ?? args[(i += 1)];
      if (value === undefined || value.startsWith("--"))
        throw usageError(command, `--${flag} needs a value`);
      parsed.values.set(flag, value);
    } else {
      const options = [...known, "--dry-run", "--verbose", "--yes", "--help"];
      throw usageError(
        command,
        `unknown option ${arg} (options: ${options.join(" ")})`,
      );
    }
  }
  return parsed;
}

export function oneOf<T extends string>(
  command: string,
  what: string,
  value: string | undefined,
  options: readonly T[],
): T {
  if (value === undefined) throw passOne(command, what, options);
  const match = options.find((option) => option === value);
  if (match === undefined)
    throw usageError(
      command,
      `${what} "${value}" is not one of ${options.join(" | ")}`,
    );
  return match;
}

function shellWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word)
    ? word
    : `'${word.replaceAll("'", "'\\''")}'`;
}

/** One line for a step. The TC_* settings every shell tool gets are collapsed unless `all`. */
export function commandLine(spec: r<RunSpec>, all = false): string {
  const shown = Object.entries(spec.env ?? {}).filter(
    ([key]) => all || !key.startsWith("TC_"),
  );
  const hidden = Object.keys(spec.env ?? {}).length - shown.length;
  const prefix = shown.map(([key, value]) => `${key}=${shellWord(value)}`);
  if (hidden > 0) prefix.unshift(`TC_*(${hidden} settings)`);
  const cwd = spec.cwd === undefined ? "" : `(cd ${shellWord(spec.cwd)}) `;
  return `${cwd}${[...prefix, ...spec.argv.map(shellWord)].join(" ")}`;
}

/** Runs a step: printed with --verbose, only printed with --dry-run. */
export async function execute(
  ctx: r<Ctx>,
  spec: r<RunSpec>,
): Promise<RunResult> {
  if (ctx.flags.dryRun) {
    ctx.out(`would run: ${commandLine(spec)}`);
    return { code: 0, stdout: "" };
  }
  if (ctx.flags.verbose) ctx.err(`$ ${commandLine(spec, true)}`);
  return ctx.host.run(spec);
}

/**
 * Whether a command that changes things may go on: --yes, or a yes on a terminal. Without a terminal and without
 * --yes it fails with what to pass instead of waiting for an answer nobody can give.
 */
export async function confirmed(
  ctx: r<Ctx>,
  command: string,
  question: string,
): Promise<boolean> {
  if (ctx.flags.yes) return true;
  if (!ctx.tty)
    throw usageError(
      command,
      `${question} Pass --yes to go ahead, or --dry-run to see what it would do (no terminal to ask on)`,
    );
  return ctx.host.ask(`${question} [y/N] `);
}
