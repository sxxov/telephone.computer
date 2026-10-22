import { rmSync } from "node:fs";
import { relative, resolve } from "node:path";
import { guardName, type Environment } from "./names";
import { redact } from "./secrets";

// How the deploy script runs things. Every command is printed before it runs (or, in a dry run, instead of running),
// is checked against the environment's name guard, and has its output kept: standard output goes only to the step that asked
// for it, and a failure prints standard error with every secret value replaced.

/**
 * What an action does: `read` only reads the Fly or Turso account, `local` touches only this Mac, `check` calls a
 * deployed endpoint, and `change` creates, changes or spends on the account.
 */
type Effect = "read" | "local" | "check" | "change";

export type Command = {
  effect: Effect;
  argv: readonly string[];
  /**
   * Where it runs: the repository root (default), the checkout of the commit being deployed, or a directory (relative
   * to the repository root, or absolute: an app build in its package, a temporary packaging directory).
   */
  cwd?: string;
  /** Extra environment for the command (a build's settings). Never printed: a value may be a password. */
  env?: Readonly<Record<string, string>>;
  /** A file passed on standard input; only its path is ever printed. */
  stdinFile?: string;
  /**
   * The environment's app or database it acts on. A command without one may only read the account's listings and the
   * owner's logins.
   */
  target?: { kind: "app" | "database"; name: string };
  /** Output goes straight to the terminal (a deploy's progress). It must never carry a secret. */
  stream?: boolean;
  timeoutMs?: number;
};

type SpawnResult = { exitCode: number; stdout: string; stderr: string };
export type Spawn = (
  command: r<Command>,
  cwd: string,
  signal: AbortSignal,
) => Promise<SpawnResult>;

const DEFAULT_TIMEOUT_MS = 120_000;
export const DEPLOY_TIMEOUT_MS = 900_000;
/** A native app build: the connector, prebuild and a release compile together take well over the deploy's limit. */
export const BUILD_TIMEOUT_MS = 5_400_000;
const STDERR_LINES = 20;
/** Text that names one of the project's apps or databases: refused unless the environment owns it. */
const NAME_IN_ARGV = /telephone-computer[a-z0-9-]*/g;
const FLAG_APP = new Set(["--app", "-a"]);
/**
 * Commands that name no app or database: the account's listings, which login is in use, and the owner's own access
 * token (held in memory, never printed). None changes the account, and none logs in.
 */
const UNTARGETED = [
  ["fly", "apps", "list"],
  ["turso", "db", "list"],
  ["fly", "auth", "token"],
  ["fly", "auth", "whoami"],
  ["fly", "orgs", "list"],
  ["turso", "auth", "whoami"],
  ["turso", "org", "list"],
  ["turso", "group", "list"],
  ["turso", "db", "locations"],
  ["fly", "version"],
  ["turso", "--version"],
];
const ACCOUNT_TOOLS = new Set(["fly", "turso"]);

/** Refuses a command that is not about one of the environment's apps or databases, before anything runs. */
function assertGuarded(command: r<Command>, env: r<Environment>) {
  const { argv, target } = command;
  if (target === undefined) {
    const allowed =
      UNTARGETED.some((prefix) =>
        prefix.every((word, index) => argv[index] === word),
      ) ||
      (command.effect === "local" && !ACCOUNT_TOOLS.has(argv[0] ?? ""));
    if (!allowed)
      throw new Error(`refusing an unguarded command: ${argv.join(" ")}`);
  } else guardName(env, target.name);
  // Only the account tools can touch an app or a database; a local build may name its own files after the project.
  if (!ACCOUNT_TOOLS.has(argv[0] ?? "")) return;
  // The organization is named by the owner and may share the project's prefix; it is not an app or a database.
  const named = argv.filter((_word, index) => argv[index - 1] !== "--org");
  for (const word of named.join(" ").match(NAME_IN_ARGV) ?? [])
    if (word !== env.tursoGroup) guardName(env, word);
  argv.forEach((word, index) => {
    if (FLAG_APP.has(word) && argv[index + 1] !== target?.name)
      throw new Error(`refusing ${argv.join(" ")}: --app is not the target`);
  });
}

const quote = (word: string) =>
  /^[\w@%+=:,./<>-]+$/.test(word) ? word : `'${word}'`;

/** A command as printed: its words, the file it reads (relative to the repository when inside it), and where it runs. */
function commandLine(
  command: r<Command>,
  checkout: string,
  repo: string,
): string {
  const where =
    command.cwd === undefined
      ? ""
      : ` [in ${command.cwd === "checkout" ? checkout : command.cwd}]`;
  const stdin =
    command.stdinFile === undefined
      ? ""
      : ` < ${displayPath(repo, command.stdinFile)}`;
  return `${command.argv.map(quote).join(" ")}${stdin}${where}`;
}

/** A command that ran and failed, or whose program is not installed: an expected outcome a caller may handle. */
export class CommandFailed extends Error {}

/** Spawns, turning a program that is not installed into a `CommandFailed` naming it. */
async function spawnOrMissing(
  spawn: Spawn,
  command: r<Command>,
  cwd: string,
  signal: AbortSignal,
) {
  try {
    return await spawn(command, cwd, signal);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      throw new CommandFailed(`${command.argv[0] ?? ""} is not installed`, {
        cause: error,
      });
    throw error;
  }
}

/** A path as printed: relative to the repository when it is inside it. */
export function displayPath(repo: string, path: string): string {
  const inside = relative(repo, path);
  return inside.startsWith("..") ? path : inside;
}

export type Runner = {
  readonly dryRun: boolean;
  /** Prints a step's heading. */
  heading(text: string): void;
  /** Prints a line of explanation. */
  note(text: string): void;
  /** Prints `effect description`, then runs `fn` unless this is a dry run (which returns undefined). */
  act<T>(
    effect: Effect,
    description: string,
    fn: () => Promise<T> | T,
  ): Promise<T | undefined>;
  /** Runs a command and returns its standard output, or undefined in a dry run. */
  run(command: r<Command>): Promise<string | undefined>;
  /** Records the checkout of the commit that commands with `cwd: "checkout"` run in. */
  setCheckout(dir: string, commit: string): void;
  /** The commit being deployed (a placeholder in a dry run, an error in a real run before the checkout exists). */
  commit(): string;
  /** Removes the temporary checkout. */
  dispose(): void;
};

type RunnerOptions = {
  dryRun: boolean;
  /** The environment whose apps and databases commands may name. */
  env: r<Environment>;
  repo: string;
  spawn: Spawn;
  print: (line: string) => void;
  /** The secret values to replace in error text. */
  secrets: () => readonly string[];
};

export function createRunner(options: r<RunnerOptions>): Runner {
  let checkout: { dir: string; commit: string } | undefined;
  const label = () => checkout?.dir ?? "<checkout>";
  const show = (effect: Effect, text: string) =>
    options.print(`  ${effect.padEnd(6)}  ${text}`);
  return {
    dryRun: options.dryRun,
    heading: (text) => options.print(`\n${text}`),
    note: (text) => options.print(`  ${text}`),
    setCheckout: (dir, commit) => {
      checkout = { dir, commit };
    },
    commit() {
      if (checkout !== undefined) return checkout.commit;
      if (options.dryRun) return "<commit>";
      throw new Error("no checkout has been made yet");
    },
    dispose() {
      if (checkout === undefined) return;
      rmSync(checkout.dir, { recursive: true, force: true });
      rmSync(`${checkout.dir}.tar`, { force: true });
    },
    async act(effect, description, fn) {
      show(effect, description);
      return options.dryRun ? undefined : await fn();
    },
    async run(command) {
      assertGuarded(command, options.env);
      show(command.effect, commandLine(command, label(), options.repo));
      if (options.dryRun) return undefined;
      const cwd =
        command.cwd === undefined
          ? options.repo
          : command.cwd === "checkout"
            ? (checkout?.dir ?? "")
            : resolve(options.repo, command.cwd);
      if (cwd === "") throw new Error("no checkout has been made yet");
      const signal = AbortSignal.timeout(
        command.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      const result = await spawnOrMissing(options.spawn, command, cwd, signal);
      if (result.exitCode !== 0) {
        const tail = redact(result.stderr, options.secrets())
          .trim()
          .split("\n")
          .slice(-STDERR_LINES)
          .join("\n");
        throw new CommandFailed(
          `${command.argv.slice(0, 3).join(" ")} failed (exit ${result.exitCode})${tail === "" ? "" : `:\n${tail}`}`,
        );
      }
      return result.stdout;
    },
  };
}

/** The real spawn: the command's own process, with standard output and error captured unless it streams. */
export const spawnCommand: Spawn = async (command, cwd, signal) => {
  const stdin =
    command.stdinFile === undefined ? "ignore" : Bun.file(command.stdinFile);
  const child = Bun.spawn([...command.argv], {
    cwd,
    ...(command.env === undefined
      ? {}
      : { env: { ...process.env, ...command.env } }),
    stdin,
    stdout: command.stream === true ? "inherit" : "pipe",
    stderr: command.stream === true ? "inherit" : "pipe",
    signal,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    command.stream === true ? "" : new Response(child.stdout).text(),
    command.stream === true ? "" : new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
};
