import { Database } from "bun:sqlite";
import { createWriteStream, mkdirSync, openSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readLines } from "../tests/support/api-process";
import { startRelay } from "../tests/support/mobile-e2e-push";
import {
  stopPaidProcesses,
  writeStackInfo,
  type StackInfo,
} from "./owner-run/processes";
import {
  DEFAULT_STOP_USD,
  DEFAULT_WARN_USD,
  formatUsd,
  spendLimits,
  spentMicros,
} from "./owner-run/spend";
import {
  loadLocalSecrets,
  ownerApiEnv,
  readOwnerInputs,
  workerEntrypoint,
} from "./owner-run/stack-env";
import { startTunnel, waitReachable } from "./owner-run/tunnel";

// The owner's real-WhatsApp stack (plan064 UI-10 part 2, C121):
//   bun --no-env-file scripts/owner-run-stack.ts --root <dir> --env-file <.env> --secrets-dir <.secrets> [--port 8787]
// Unlike scripts/mobile-e2e-stack.ts it runs the real thing end to end:
// - the API on the production entrypoint with the real OpenAI key (gpt-6-luna, C81), Sign in with Google against
//   Google's published keys for the owner's client ids (no fake key set, no seeded user), local worker machines
//   that call OpenAI with the same key;
// - the notification relay with real FCM (the owner's service account key, C110), whose public origin is a
//   Cloudflare quick tunnel to it, so WhatsApp's servers can reach it (C121);
// - the spend guard (scripts/spend-guard.ts), which stops the API and the workers at the owner's US$10 cap.
// The app reaches the API on <port> and the relay on <port>+3 through `adb reverse`. Nothing is seeded: a person
// who has signed in gets a Space from `scripts/grant-pilot.ts`. State (databases, logs, secrets) stays in
// --root and is never deleted by the stack. SIGINT or SIGTERM stops everything.

const repository = fileURLToPath(new URL("../", import.meta.url));
const usage =
  "Usage: bun scripts/owner-run-stack.ts --root <dir> --env-file <.env> --secrets-dir <.secrets> [--port <1024-65531>] [--warn-usd 8] [--stop-usd 10]";

function options() {
  const { values } = parseArgs({
    options: {
      root: { type: "string" },
      "env-file": { type: "string" },
      "secrets-dir": { type: "string" },
      port: { type: "string", default: "8787" },
      "warn-usd": { type: "string", default: String(DEFAULT_WARN_USD) },
      "stop-usd": { type: "string", default: String(DEFAULT_STOP_USD) },
    },
  });
  const port = Number(values.port);
  const limits = spendLimits(values["warn-usd"], values["stop-usd"]);
  if (
    values.root === undefined ||
    values["env-file"] === undefined ||
    values["secrets-dir"] === undefined ||
    !Number.isSafeInteger(port) ||
    port < 1024 ||
    port > 65531
  )
    throw new Error(usage);
  if (limits.kind === "invalid") throw new Error(`${limits.message}. ${usage}`);
  return {
    root: resolve(values.root),
    envFile: resolve(values["env-file"]),
    secretsDir: resolve(values["secrets-dir"]),
    port,
    limits: limits.limits,
    warnUsd: values["warn-usd"],
    stopUsd: values["stop-usd"],
  };
}

async function migrate(env: r<Record<string, string>>) {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "packages/server/api/src/migrate.ts"],
    { cwd: repository, env: { ...env }, stdout: "ignore", stderr: "pipe" },
  );
  const [code, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`control DB migration failed: ${stderr}`);
}

/** Starts the API on the production entrypoint (no fetch redirect) and resolves once both listeners are up. */
async function startApi(env: r<Record<string, string>>, root: string) {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "packages/server/api/src/main.ts"],
    {
      cwd: repository,
      env: { ...env },
      stdout: "pipe",
      stderr: openSync(join(root, "api-stderr.log"), "a"),
    },
  );
  const listening = Promise.withResolvers<void>();
  const up = new Set<string>();
  const log = createWriteStream(join(root, "api.log"), { flags: "a" });
  void readLines(child.stdout, (line) => {
    log.write(`${line}\n`);
    const event = JSON.parse(line) as { event?: string; kind?: string };
    if (event.event !== "api.listening" || event.kind === undefined) return;
    up.add(event.kind);
    if (up.has("public") && up.has("private")) listening.resolve();
  }).finally(() => log.end());
  void child.exited.then((code) =>
    listening.reject(new Error(`the API exited (${code}); see ${root}`)),
  );
  await listening.promise;
  return child;
}

/** Refuses to start paid processes when the ledger already shows the cap: raising it is the owner's decision. */
function refuseOverCap(controlDb: string, stopMicros: number) {
  const control = new Database(controlDb, { readonly: true });
  try {
    control.run("PRAGMA busy_timeout = 5000");
    const spent = spentMicros(control);
    if (spent >= stopMicros)
      throw new Error(
        `the ledger already shows US$${formatUsd(spent)}, at or over the cap of US$${formatUsd(stopMicros)}; the owner must approve a higher --stop-usd`,
      );
  } finally {
    control.close();
  }
}

type Settings = ReturnType<typeof options>;
type Child = ReturnType<typeof Bun.spawn>;

/** The spend guard, as its own process so a stack that dies cannot take the cap with it. */
function startGuard(settings: r<Settings>) {
  const log = openSync(join(settings.root, "guard.log"), "a");
  return Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "scripts/spend-guard.ts",
      "--root",
      settings.root,
      "--warn-usd",
      settings.warnUsd,
      "--stop-usd",
      settings.stopUsd,
    ],
    {
      cwd: repository,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      stdout: log,
      stderr: log,
    },
  );
}

/** Reports a process that exits while the stack runs; the stack does not restart anything. */
function watch(name: string, exited: Promise<number>) {
  void exited.then((code) =>
    console.log(JSON.stringify({ event: "owner_run.exited", name, code })),
  );
}

/**
 * Starts the tunnel, the API, the relay and the guard, in the order each needs the one before, and records
 * their processes in stack.json. A failure stops whatever had started.
 */
async function start(settings: r<Settings>) {
  const { root, port } = settings;
  const relayPort = port + 3;
  for (const dir of ["tenants", "machines"])
    mkdirSync(join(root, dir), { recursive: true });
  const inputs = readOwnerInputs(settings.envFile, settings.secretsDir);
  const secrets = loadLocalSecrets(root);
  const env = ownerApiEnv({
    root,
    port,
    relayPort,
    repository,
    inputs,
    secrets,
  });
  await migrate(env);
  refuseOverCap(join(root, "control.db"), settings.limits.stopMicros);

  const started: Child[] = [];
  try {
    const tunnel = await startTunnel(root, relayPort);
    started.push(tunnel.child);
    const api = await startApi(env, root);
    started.push(api);
    // The relay reads its FCM key from this process's environment (tests/support/mobile-e2e-push.ts).
    process.env.FCM_SERVICE_ACCOUNT = inputs.fcmServiceAccount;
    const relay = await startRelay({
      root,
      port: relayPort,
      publicOrigin: tunnel.origin,
      capabilityPublicKey: secrets.pushPublicKey,
      repository,
    });
    started.push(relay);
    const reachableMs = await waitReachable(tunnel.origin);
    const info: StackInfo = {
      stackPid: process.pid,
      apiPid: api.pid,
      relayPid: relay.pid,
      tunnelPid: tunnel.child.pid,
      machinesRoot: join(root, "machines"),
      workerEntrypoint: workerEntrypoint(repository),
      controlUrl: `http://127.0.0.1:${port}`,
      relayUrl: `http://127.0.0.1:${relayPort}`,
      relayOrigin: tunnel.origin,
      startedAt: new Date().toISOString(),
    };
    writeStackInfo(root, info);
    const guard = startGuard(settings);
    started.push(guard);
    const recorded = { ...info, guardPid: guard.pid };
    writeStackInfo(root, recorded);
    for (const [name, child] of [
      ["api", api],
      ["relay", relay],
      ["tunnel", tunnel.child],
      ["guard", guard],
    ] as const)
      watch(name, child.exited);
    console.log(
      JSON.stringify({
        event: "owner_run.ready",
        ...recorded,
        tunnelReachableMs: reachableMs,
        root,
      }),
    );
    return { info: recorded, relay, tunnel: tunnel.child, guard };
  } catch (error) {
    for (const child of started) child.kill("SIGTERM");
    throw error;
  }
}

const settings = options();
const running = await start(settings);
const stop = Promise.withResolvers<void>();
process.once("SIGINT", () => stop.resolve());
process.once("SIGTERM", () => stop.resolve());
await stop.promise;
running.guard.kill("SIGTERM");
await stopPaidProcesses(running.info);
running.relay.kill("SIGTERM");
running.tunnel.kill("SIGTERM");
console.log(
  JSON.stringify({ event: "owner_run.stopped", root: settings.root }),
);
