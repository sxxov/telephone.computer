/** What the dev CLI does to the machine, behind one interface so the unit tests run it with a fake (C149). */

export interface RunSpec {
  readonly argv: readonly string[];
  readonly cwd?: string;
  /** Added to the inherited environment. */
  readonly env?: Readonly<Record<string, string>>;
  /** Removed from the inherited environment. */
  readonly unsetEnv?: readonly string[];
  /** Capture stdout instead of passing it through. */
  readonly capture?: boolean;
}

export interface RunResult {
  code: number;
  stdout: string;
}

export interface Host {
  /** Runs to completion; output goes to the terminal unless `capture`. */
  run(spec: r<RunSpec>): Promise<RunResult>;
  /** Starts a process in its own process group, output to `logFile`; returns its pid. */
  spawnDetached(spec: r<RunSpec>, logFile: string): number;
  /** Signals the process group `pid` leads. A group that is already gone is not an error. */
  signalGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void;
  pidAlive(pid: number): boolean;
  /** Nothing accepts connections on 127.0.0.1 or ::1 at `port`. */
  portFree(port: number): Promise<boolean>;
  /** The body of a GET, or undefined when it did not answer within `timeoutMs`. */
  fetchText(url: string, timeoutMs: number): Promise<string | undefined>;
  exists(path: string): boolean;
  readText(path: string): string | undefined;
  writeText(path: string, text: string): void;
  mkdirp(path: string): void;
  remove(path: string): void;
  listDir(path: string): string[];
  /** Milliseconds, from a clock the tests move with `sleep`. */
  now(): number;
  sleep(ms: number): Promise<void>;
  /** A yes/no on the terminal; only called when stdin is a terminal. */
  ask(question: string): Promise<boolean>;
}
