import type { AuthProvider } from "@common/contracts/http/auth";
import type { ExtractWindowInput } from "@server/common/memory/extract";
import { Database } from "bun:sqlite";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readLines } from "../tests/support/api-process";
import { AUTH_TEST_ENV } from "../tests/support/auth-harness-env";
import {
  serveFakeJwks,
  serveFakeSignIn,
  type FakeUser,
} from "../tests/support/fake-provider";
import {
  FIXED_SPACE_IDS,
  renameSpaceIds,
  seedSpaces,
  seedUser,
  waitForActive,
  type SpaceIds,
} from "../tests/support/mobile-e2e-seed";
import { capabilityKeys } from "../tests/support/relay-keys";
import {
  startFakeLlm,
  type ExtractAnswer,
  type ReplyabilityAnswer,
} from "../tests/support/llm-server";
import { makeTempDir } from "../tests/support/tmp";
import { startFakeSource, startRelay } from "../tests/support/mobile-e2e-push";

// The local backend the app's end-to-end flows run against (M5, packages/client/messenger/.maestro):
//   bun --no-env-file scripts/mobile-e2e-stack.ts [--port 8787] [--root <dir>] [--keep]
// It runs the real API (main.ts) with local worker machines running the real ingest worker, a fake model on
// loopback for the workers and for the API (tests/support/openai-redirect.ts), and one user for each provider,
// signed in through a fake Apple and a fake Google (tests/support/fake-provider.ts: the stack serves their public
// key set on loopback as APPLE_JWKS_URL and GOOGLE_JWKS_URL), each holding two pilot grants, so the app can create
// paid Spaces (two more fund the seeded Spaces). Each user also has the two Spaces UI work needs, "Falcon team" and
// "Lunch plans", with fixed ids (tests/support/mobile-e2e-seed.ts: the fake phone's chats are registered, Mum is in
// no Space); the ids are in the ready line's `spaces` (Google user) and `appleSpaces`. The app's native sign-in
// prompts cannot be driven (C126), so an end-to-end build (UI-10) takes its identity token from the stack, on
// <port>+2, and signs in with it through the real endpoint. Build the app with
//   EXPO_PUBLIC_CONTROL_URL=http://127.0.0.1:<port> EXPO_PUBLIC_E2E_SIGN_IN=1
//   EXPO_PUBLIC_E2E_SIGN_IN_URL=http://127.0.0.1:<port>+2
//   EXPO_PUBLIC_PILOT_GRANTS=1
// (on an Android emulator, `adb reverse tcp:<port> tcp:<port>` and the same for <port>+2). EXPO_PUBLIC_PILOT_GRANTS=1
// creates Spaces with those pilot grants; without it the app buys through the store (P3-19).
// Nothing calls a paid service. The databases and the API log live under --root (TEST_TMP) and are deleted
// when it stops (Ctrl-C or SIGTERM) unless --keep.
// --relay also runs the notification relay on <port>+3 and the fake source's push server (tests/support/mobile-e2e-push.ts,
// plan064 M0); build the app with EXPO_PUBLIC_RELAY_URL=http://127.0.0.1:<port>+3 and reverse both ports.
// --relay-origin names the relay's public HTTPS origin (a Cloudflare quick tunnel to <port>+3); the default
// is an unreachable placeholder, which local source pushes never use.

const USERS: Record<AuthProvider, FakeUser> = {
  apple: {
    provider: "apple",
    subject: "e2e-apple-subject",
    email: "e2e-apple@telephone.test",
  },
  google: {
    provider: "google",
    subject: "e2e-google-subject",
    email: "e2e-google@telephone.test",
  },
};
// The app's version (app.config.ts); older builds are told to update.
const MIN_APP_VERSION = "0.1.0";
const STOP_GRACE_MS = 5000;
const repository = fileURLToPath(new URL("../", import.meta.url));

function options() {
  const { values } = parseArgs({
    options: {
      port: { type: "string", default: "8787" },
      root: { type: "string" },
      keep: { type: "boolean", default: false },
      relay: { type: "boolean", default: false },
      "relay-origin": { type: "string", default: "https://relay.invalid/" },
    },
  });
  const port = Number(values.port);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65534)
    throw new Error(
      "Usage: bun scripts/mobile-e2e-stack.ts [--port <1024-65534>] [--root <dir>] [--keep] [--relay [--relay-origin <https origin>]]",
    );
  return {
    port,
    root: values.root,
    keep: values.keep,
    relay: values.relay,
    relayOrigin: values["relay-origin"],
  };
}

/**
 * One memory per window, citing its first message, so the memory browser has rows; for a remember request
 * (P3-18), a memory citing the message the person asked to remember.
 */
const firstMessageMemory: ExtractAnswer = (input: r<ExtractWindowInput>) => {
  const cited =
    input.messages.find((message) => message.id === input.remember) ??
    input.messages[0]!;
  const speaker = input.participants.find((item) => item.id === cited.sender);
  return {
    memories: [
      {
        content: `${speaker?.name || "Someone"} said: ${cited.text}`,
        sourceRefIds: [cited.id],
        speakerRef: cited.sender,
        subjectRef: null,
        supersedesIds: [],
        calendar: [],
      },
    ],
  };
};

/** Questions (ending in ? or ？) are replyable; nothing else is. */
const questionsReplyable: ReplyabilityAnswer = (input) => ({
  targets: input.targets.map((id) => ({
    id,
    replyable: /[?？]\s*$/u.test(
      input.messages.find((message) => message.id === id)?.text ?? "",
    ),
  })),
});

function apiEnv(root: string, port: number, llmUrl: string, jwksUrl: string) {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    PORT: String(port),
    PUBLIC_HOST: "127.0.0.1",
    PRIVATE_PORT: String(port + 1),
    PRIVATE_HOST: "127.0.0.1",
    MIN_APP_VERSION,
    SHUTDOWN_GRACE_MS: "2000",
    CONTROL_DB_URL: `file://${join(root, "control.db")}`,
    TENANT_DB_PROVIDER: "file",
    TENANT_DB_FILE_ROOT: join(root, "tenants"),
    // The app sends its own origin (expo-origin), so the auth origin is only a well-formed HTTPS origin.
    AUTH_BASE_URL: `https://127.0.0.1:${port}`,
    AUTH_SECRET: "mobile-e2e-auth-secret-for-local-runs-only",
    // The fake providers: tokens issued to the ids the stack names (the app's bundle id for Apple), signed by the
    // key the stack serves.
    APPLE_CLIENT_IDS: AUTH_TEST_ENV.APPLE_CLIENT_IDS,
    APPLE_JWKS_URL: jwksUrl,
    GOOGLE_CLIENT_IDS: AUTH_TEST_ENV.GOOGLE_CLIENT_IDS,
    GOOGLE_JWKS_URL: jwksUrl,
    OPENAI_API_KEY: "e2e-openai-key",
    OPENAI_REDIRECT_URL: llmUrl,
    WORKER_MACHINES: "local",
    LOCAL_MACHINES_ROOT: join(root, "machines"),
    LOCAL_WORKER_ENTRYPOINT: join(
      repository,
      "packages/server/ingest-worker/src/main.ts",
    ),
    API_PRIVATE_URL: `http://127.0.0.1:${port + 1}`,
    JOB_CAPABILITY_SECRET: "mobile-e2e-capability-secret-for-local-runs-only",
    WORKER_LLM_BASE_URL: llmUrl,
    WORKER_LLM_API_KEY: "e2e-openai-key",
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

/** Starts the API on the production entrypoint and resolves once both listeners are up. */
async function startApi(env: r<Record<string, string>>, root: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--preload",
      "./tests/support/openai-redirect.ts",
      "packages/server/api/src/main.ts",
    ],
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

/** Stops the API and resolves once it is gone: the graceful stop first, then a kill after the grace. */
let api: Awaited<ReturnType<typeof startApi>>;
async function stopApi() {
  const child = api;
  child.kill("SIGTERM");
  const stopped = await Promise.race([
    child.exited.then(() => true),
    Bun.sleep(STOP_GRACE_MS).then(() => false),
  ]);
  if (!stopped) child.kill("SIGKILL");
  await child.exited;
}

/** Kills every worker process a local machine booted, so none outlives the stack. */
function killWorkers(machinesRoot: string) {
  const path = join(machinesRoot, "registry", "registry.sqlite");
  if (!existsSync(path)) return;
  const registry = new Database(path, { readonly: true });
  try {
    const rows = registry
      .query(
        "SELECT pid FROM machine_events WHERE kind = 'booted' AND pid IS NOT NULL",
      )
      .all() as { pid: number }[];
    for (const { pid } of rows) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "ESRCH"
        ))
          throw error;
      }
    }
  } finally {
    registry.close();
  }
}

const settings = options();
const root =
  settings.root === undefined
    ? await makeTempDir("mobile-e2e-")
    : resolve(settings.root);
for (const dir of ["tenants", "machines"])
  mkdirSync(join(root, dir), { recursive: true });
const llm = startFakeLlm(firstMessageMemory, questionsReplyable);
const keys = capabilityKeys();
const jwks = serveFakeJwks();
const relayPort = settings.port + 3;
const env = {
  ...apiEnv(root, settings.port, llm.baseUrl, jwks.url),
  // The API tells the relay on this machine when it revokes a device (M4b).
  ...(settings.relay
    ? {
        PUSH_CAPABILITY_SIGNING_KEY: keys.signingKey,
        NOTIFICATION_RELAY_URL: `http://127.0.0.1:${relayPort}`,
      }
    : {}),
};
await migrate(env);
// The relay is up before the seeding, which revokes its seed devices: the API tells the relay of each revocation.
const relay = settings.relay
  ? await startRelay({
      root,
      port: relayPort,
      publicOrigin: settings.relayOrigin,
      capabilityPublicKey: keys.publicKey,
      repository,
    })
  : undefined;
const source = settings.relay
  ? startFakeSource(`http://127.0.0.1:${relayPort}`, (accounts: number) =>
      console.log(
        JSON.stringify({ event: "fake_source.registered", accounts }),
      ),
    )
  : undefined;
api = await startApi(env, root);
const origin = `http://127.0.0.1:${settings.port}`;
const controlDb = join(root, "control.db");
// Each user's Spaces are made through the API, which picks their ids; with the API stopped they are renamed to
// the fixed ids, and the API starts again on the same databases (tests/support/mobile-e2e-seed.ts).
const made: Partial<Record<AuthProvider, SpaceIds>> = {};
for (const user of Object.values(USERS))
  made[user.provider] = await seedSpaces(
    await seedUser(origin, controlDb, user, MIN_APP_VERSION),
  );
await waitForActive(controlDb);
await stopApi();
renameSpaceIds(
  controlDb,
  Object.values(USERS).flatMap(({ provider }) => [
    {
      from: made[provider]!.falconTeam,
      to: FIXED_SPACE_IDS[provider].falconTeam,
    },
    {
      from: made[provider]!.lunchPlans,
      to: FIXED_SPACE_IDS[provider].lunchPlans,
    },
  ]),
);
api = await startApi(env, root);
// The end-to-end build takes its identity token here (port + 2: the API's are + 0 and + 1, the relay's + 3).
const signIn = serveFakeSignIn(USERS, settings.port + 2);
console.log(
  JSON.stringify({
    event: "mobile_e2e.ready",
    controlUrl: origin,
    signInUrl: `http://127.0.0.1:${settings.port + 2}`,
    ...(settings.relay ? { relayUrl: `http://127.0.0.1:${relayPort}` } : {}),
    spaces: FIXED_SPACE_IDS.google,
    appleSpaces: FIXED_SPACE_IDS.apple,
    root,
  }),
);
const stop = Promise.withResolvers<void>();
process.once("SIGINT", () => stop.resolve());
process.once("SIGTERM", () => stop.resolve());
await stop.promise;
await source?.stop();
relay?.kill("SIGTERM");
await stopApi();
killWorkers(join(root, "machines"));
await llm.stop();
await signIn.stop();
await jwks.stop();
const calls: Record<string, number> = {};
for (const call of llm.calls) calls[call.task] = (calls[call.task] ?? 0) + 1;
console.log(JSON.stringify({ event: "mobile_e2e.stopped", modelCalls: calls }));
if (!settings.keep) rmSync(root, { recursive: true, force: true });
