import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline/promises";
import type { Host, RunSpec } from "./host";

function environment(spec: r<RunSpec>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const key of spec.unsetEnv ?? []) delete env[key];
  return { ...env, ...spec.env };
}

function accepts(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.setTimeout(500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

async function fetchText(
  url: string,
  timeoutMs: number,
): Promise<string | undefined> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return await response.text();
  } catch (error) {
    // No answer in time, or nothing listening: the caller's "not up yet". Anything else is a bug.
    if (
      error instanceof TypeError ||
      (error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError"))
    )
      return undefined;
    throw error;
  }
}

async function ask(question: string): Promise<boolean> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

function realFiles(): Pick<
  Host,
  "exists" | "readText" | "writeText" | "mkdirp" | "remove" | "listDir"
> {
  return {
    exists: (path) => existsSync(path),
    readText: (path) =>
      existsSync(path) ? readFileSync(path, "utf8") : undefined,
    writeText(path, text) {
      mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
      writeFileSync(path, text);
    },
    mkdirp: (path) => void mkdirSync(path, { recursive: true }),
    remove: (path) => rmSync(path, { recursive: true, force: true }),
    listDir: (path) => (existsSync(path) ? readdirSync(path) : []),
  };
}

/** The machine as it is: real processes, files, sockets and terminal. */
export function realHost(): Host {
  return {
    run(spec) {
      const [command, ...args] = spec.argv;
      const result = spawnSync(command!, args, {
        cwd: spec.cwd,
        env: environment(spec),
        stdio: spec.capture ? ["inherit", "pipe", "inherit"] : "inherit",
        encoding: "utf8",
      });
      return Promise.resolve({
        code: result.status ?? 1,
        stdout: spec.capture ? result.stdout : "",
      });
    },
    spawnDetached(spec, logFile) {
      const [command, ...args] = spec.argv;
      mkdirSync(logFile.slice(0, logFile.lastIndexOf("/")), {
        recursive: true,
      });
      const log = openSync(logFile, "a");
      const child = spawn(command!, args, {
        cwd: spec.cwd,
        env: environment(spec),
        detached: true,
        stdio: ["ignore", log, log],
      });
      child.unref();
      return child.pid ?? 0;
    },
    signalGroup(pid, signal) {
      try {
        process.kill(-pid, signal);
      } catch (error) {
        if ((error as { code?: string }).code !== "ESRCH") throw error;
      }
    },
    pidAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        return (error as { code?: string }).code === "EPERM";
      }
    },
    async portFree(port) {
      const used = await Promise.all([
        accepts(port, "127.0.0.1"),
        accepts(port, "::1"),
      ]);
      return !used.some(Boolean);
    },
    fetchText,
    ...realFiles(),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ask,
  };
}
