import type { AuthProvider } from "@common/contracts/http/auth";
import type { ExtractWindowInput } from "@server/common/memory/extract";
import { Database } from "bun:sqlite";
import { createWriteStream, existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines } from "../api-process";
import { AUTH_TEST_ENV } from "../auth-harness-env";
import {
  serveFakeJwks,
  serveFakeSignIn,
  type FakeUser,
} from "../fake-provider";
import {
  startFakeLlm,
  type ExtractAnswer,
  type FakeLlm,
  type ReplyabilityAnswer,
} from "../llm-server";
import { FaultProxy } from "./proxy";

// The local backend of the first-run scenario: the real API (main.ts) with local worker machines running the
// real ingest worker, a fake model on loopback for the workers and the API, a fake Apple and Google, and file
// tenants, as scripts/mobile-e2e-stack.ts runs them for the app's end-to-end flows. Unlike that script it
// is a library: the scenario kills the API with SIGKILL and starts it again on the same ports and the same
// databases, and puts a fault proxy (proxy.ts) between the phone and the API. Nothing here calls a paid
// service. The two scripts share no code today; the script can import this module in a later change.

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const MIN_APP_VERSION = "0.1.0";
const STOP_GRACE_MS = 5000;

/** The signed-in user of the scenario, at the fake Google. */
export const SCENARIO_USER: FakeUser = {
  provider: "google",
  subject: "first-run-google-subject",
  email: "first-run@telephone.test",
};
const USERS: Record<AuthProvider, FakeUser> = {
  apple: { ...SCENARIO_USER, provider: "apple" },
  google: SCENARIO_USER,
};

/** One memory per window, citing its first message, so a history run has something to commit. */
const firstMessageMemory: ExtractAnswer = (input: r<ExtractWindowInput>) => {
  const cited = input.messages[0]!;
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

/** A port nothing holds right now; the stack fixes the API's ports before it starts it, so a restart reuses them. */
function freePort(): number {
  const probe = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(null),
  });
  const port = probe.port ?? 0;
  void probe.stop(true);
  return port;
}

type Ports = { readonly public: number; readonly private: number };

function apiEnv(
  root: string,
  ports: r<Ports>,
  llmUrl: string,
  jwksUrl: string,
) {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    PORT: String(ports.public),
    PUBLIC_HOST: "127.0.0.1",
    PRIVATE_PORT: String(ports.private),
    PRIVATE_HOST: "127.0.0.1",
    MIN_APP_VERSION,
    SHUTDOWN_GRACE_MS: "2000",
    CONTROL_DB_URL: `file://${join(root, "control.db")}`,
    TENANT_DB_PROVIDER: "file",
    TENANT_DB_FILE_ROOT: join(root, "tenants"),
    AUTH_BASE_URL: `https://127.0.0.1:${ports.public}`,
    AUTH_SECRET: "first-run-auth-secret-for-local-runs-only",
    APPLE_CLIENT_IDS: AUTH_TEST_ENV.APPLE_CLIENT_IDS,
    APPLE_JWKS_URL: jwksUrl,
    GOOGLE_CLIENT_IDS: AUTH_TEST_ENV.GOOGLE_CLIENT_IDS,
    GOOGLE_JWKS_URL: jwksUrl,
    OPENAI_API_KEY: "first-run-openai-key",
    OPENAI_REDIRECT_URL: llmUrl,
    WORKER_MACHINES: "local",
    LOCAL_MACHINES_ROOT: join(root, "machines"),
    LOCAL_WORKER_ENTRYPOINT: join(
      repository,
      "packages/server/ingest-worker/src/main.ts",
    ),
    API_PRIVATE_URL: `http://127.0.0.1:${ports.private}`,
    JOB_CAPABILITY_SECRET: "first-run-capability-secret-for-local-runs-only",
    WORKER_LLM_BASE_URL: llmUrl,
    WORKER_LLM_API_KEY: "first-run-openai-key",
  };
}

async function migrate(env: r<Record<string, string>>): Promise<void> {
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

/** What the stack asks of the API process: SIGKILL or SIGTERM, and when it has exited. */
interface ApiHandle {
  kill(signal: "SIGKILL" | "SIGTERM"): void;
  readonly exited: Promise<number>;
}

/** Starts the API on the production entrypoint and resolves once both listeners are up. */
async function spawnApi(
  env: r<Record<string, string>>,
  root: string,
): Promise<ApiHandle> {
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
  return { kill: (signal) => child.kill(signal), exited: child.exited };
}

/** Kills every worker process a local machine booted, so none outlives the stack. */
function killWorkers(machinesRoot: string): void {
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

/** Runs `change` on the control database of the stack, with the API running or not. */
function withControlDb<T>(root: string, change: (db: Database) => T): T {
  const db = new Database(join(root, "control.db"));
  try {
    db.run("PRAGMA busy_timeout = 10000");
    return change(db);
  } finally {
    db.close();
  }
}

/**
 * The stack under `root` (a directory the caller removes). `origin` is the
 * fault proxy's: the origin the app and the runtime call.
 */
export class FirstRunStack {
  /** The proxy's origin: what the app and the runtime are told the API is. */
  readonly origin: string;
  readonly signInUrl: string;
  readonly llm: FakeLlm;
  /** The network and route faults between the phone and the API. */
  readonly faults: FaultProxy;
  readonly #root: string;
  readonly #env: r<Record<string, string>>;
  readonly #servers: { stop(): unknown }[];
  #api: ApiHandle | undefined;
  #stopped = false;

  private constructor(root: string) {
    for (const dir of ["tenants", "machines"])
      mkdirSync(join(root, dir), { recursive: true });
    this.#root = root;
    this.llm = startFakeLlm(firstMessageMemory, questionsReplyable);
    const jwks = serveFakeJwks();
    const ports: Ports = { public: freePort(), private: freePort() };
    this.#env = apiEnv(root, ports, this.llm.baseUrl, jwks.url);
    this.faults = new FaultProxy(() => ({
      host: "127.0.0.1",
      port: ports.public,
    }));
    const signIn = serveFakeSignIn(USERS, 0);
    this.origin = this.faults.origin;
    this.signInUrl = `http://127.0.0.1:${String(signIn.port)}`;
    this.#servers = [signIn, jwks];
  }

  static async start(root: string): Promise<FirstRunStack> {
    const stack = new FirstRunStack(root);
    await migrate(stack.#env);
    await stack.startApi();
    return stack;
  }

  get #running(): ApiHandle {
    if (this.#api === undefined) throw new Error("the API is not running");
    return this.#api;
  }

  /** kill -9 of the API: no shutdown, in-flight requests lost; machines keep running as on Fly. */
  async killApi(): Promise<void> {
    this.#running.kill("SIGKILL");
    await this.#running.exited;
  }

  /** Starts the API again on the same ports and databases. */
  async startApi(): Promise<void> {
    this.#api = await spawnApi(this.#env, this.#root);
  }

  /** The id of the user with this email, once they have signed in. */
  userId(email: string): string {
    return withControlDb(this.#root, (db) => {
      const row = db
        .query("SELECT id FROM user WHERE email = ?")
        .get(email) as { id: string } | null;
      if (row === null) throw new Error(`no user ${email}`);
      return row.id;
    });
  }

  /**
   * Operator-granted pilot grants, as the e2e stack seeds them: each lets the user create one paid Space. A grant
   * carries terms (BP-01): none gives the default Company plan; `terms` gives the Space its plan, seats and
   * monthly messages, as `grant-pilot --plan enterprise --seats --messages` does (BP-04: a small quota reaches the
   * history pause quickly).
   */
  grantPilot(
    userId: string,
    count: number,
    prefix = "first-run",
    terms?: r<{ plan: string; seats: number; monthlyMessages: number }>,
  ): void {
    withControlDb(this.#root, (db) => {
      for (let grant = 1; grant <= count; grant++)
        if (terms === undefined)
          db.run(
            "INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id) VALUES (?, ?, ?, NULL)",
            [`${prefix}-grant-${String(grant)}`, userId, Date.now()],
          );
        else
          db.run(
            `INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id, plan, seats, monthly_messages, source)
              VALUES (?, ?, ?, NULL, ?, ?, ?, 'operator')`,
            [
              `${prefix}-grant-${String(grant)}`,
              userId,
              Date.now(),
              terms.plan,
              terms.seats,
              terms.monthlyMessages,
            ],
          );
    });
  }

  /** One read of the control database, for the scenario's assertions about what the API holds. */
  readControl<T>(sql: string, ...params: readonly (string | number)[]): T[] {
    return withControlDb(
      this.#root,
      (db) => db.query(sql).all(...params) as T[],
    );
  }

  /** The model calls each task has had, for the evidence. */
  modelCalls(): Record<string, number> {
    const calls: Record<string, number> = {};
    for (const call of this.llm.calls)
      calls[call.task] = (calls[call.task] ?? 0) + 1;
    return calls;
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    this.faults.stop();
    this.#running.kill("SIGTERM");
    const done = await Promise.race([
      this.#running.exited.then(() => true),
      Bun.sleep(STOP_GRACE_MS).then(() => false),
    ]);
    if (!done) this.#running.kill("SIGKILL");
    killWorkers(join(this.#root, "machines"));
    await this.llm.stop();
    for (const server of this.#servers) await server.stop();
  }
}
