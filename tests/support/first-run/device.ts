import {
  LocalConnection,
  WhatsAppLoginStatus,
} from "@common/contracts/connector";
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines } from "../api-process";

// The messenger core of the first-run scenario: the Go runtime of the app (connector, local database, sync
// service) on its own process, with the fake WhatsApp server and its phone beside it. The process is the
// Go test binary of packages/client/messenger/modules/connector-runtime/go/mobile with FIRST_RUN_DEVICE=1
// (first_run_device_test.go), which answers the native module's calls over stdin and stdout. A scenario that
// kills it kills the runtime with SIGKILL, as the OS does the app; starting it again opens the same directory.

const GO_MODULE = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/connector-runtime/go/",
    import.meta.url,
  ),
);
const LINE_PREFIX = "@@ ";
const STOP_GRACE_MS = 10_000;
/** The pause the connector keeps after the last history chunk before it creates the chats (production: 1 minute). */
const DISPATCH_WAIT_MS = 500;

/** Builds the device binary into `directory`; Go's build cache keeps the compiled packages, so it is a link. */
export async function buildDeviceBinary(directory: string): Promise<string> {
  const output = join(directory, "device.test");
  const child = Bun.spawn(
    [
      process.env.GO_BIN ?? "go",
      "test",
      "-c",
      "-tags",
      "sqlite_fts5",
      "-o",
      output,
      "./mobile",
    ],
    {
      cwd: GO_MODULE,
      env: {
        ...process.env,
        GOTOOLCHAIN: "local",
        GOPROXY: "off",
        GOFLAGS: "-mod=readonly",
      },
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  const [code, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]);
  if (code !== 0)
    throw new Error(`building the device binary failed: ${stderr}`);
  return output;
}

/** A content-free log line of the runtime: the sync service logs fact ids, kinds and codes only. */
export type DeviceLog = Record<string, unknown>;

/** One history plan: the conversations, messages and payloads of the phone's first sync. */
export type HistoryPlan = {
  readonly conversations: number;
  readonly messages: number;
  readonly payloads: number;
  readonly seed: number;
};

/** The native module as the app's generated bridge sees it. */
export interface NativeModule {
  call(network: string, method: string, request: string): Promise<string>;
  addListener(
    event: string,
    listener: (event: r<{ change: unknown }>) => void,
  ): { remove(): void };
}

/** The WhatsApp login calls the app's login class makes (U17), answered by the runtime. */
export interface LoginCalls {
  open(): Promise<LocalConnection>;
  start(connection: r<LocalConnection>): Promise<{ attemptId: string }>;
  next(
    connection: r<LocalConnection>,
    attemptId: string,
  ): Promise<WhatsAppLoginStatus>;
  submitPhone(
    connection: r<LocalConnection>,
    attemptId: string,
    phoneNumber: string,
  ): Promise<void>;
  cancel(connection: r<LocalConnection>, attemptId: string): Promise<void>;
}

type Listener = (payload: string) => void;
type Reply = {
  id?: number;
  result?: unknown;
  error?: string;
  event?: string;
  payload?: string;
};

/** One device process on a data directory, opened and ready. */
export class Device {
  readonly logs: DeviceLog[] = [];
  readonly native: NativeModule;
  readonly login: LoginCalls;
  readonly #child: ReturnType<typeof Bun.spawn<"pipe", "pipe", "pipe">>;
  readonly #pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: unknown) => void }
  >();
  readonly #listeners = new Map<string, Set<Listener>>();
  readonly #dir: string;
  #nextId = 1;
  #dead: Error | null = null;
  #identity: LocalConnection | undefined;

  private constructor(binary: string, dataDir: string, generation: number) {
    this.#dir = dataDir;
    this.#child = Bun.spawn(
      [binary, "-test.run", "^TestFirstRunDevice$", "-test.count=1"],
      {
        cwd: join(GO_MODULE, "mobile"),
        env: { ...process.env, FIRST_RUN_DEVICE: "1" },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const stderrLog = createWriteStream(
      join(dataDir, `device-${String(generation)}.log`),
    );
    void readLines(this.#child.stdout, (line) => this.#read(line));
    void readLines(this.#child.stderr, (line) => {
      stderrLog.write(`${line}\n`);
      this.#log(line);
    }).finally(() => stderrLog.end());
    void this.#child.exited.then((code) =>
      this.#fail(`the device exited (${String(code)})`),
    );
    this.native = {
      call: (_network: string, method: string, request: string) =>
        this.rpc<string>("call", { method, request }),
      addListener: (event, listener) => {
        const wrapped: Listener = (payload) => listener({ change: payload });
        const set = this.#listeners.get(event) ?? new Set<Listener>();
        set.add(wrapped);
        this.#listeners.set(event, set);
        return { remove: () => void set.delete(wrapped) };
      },
    };
    this.login = this.#loginCalls();
  }

  /**
   * Starts the device process on `dataDir` (the connector's directory: kept
   * across kills, as the app's is) and opens the runtime there.
   */
  static async start(
    binary: string,
    dataDir: string,
    account: string,
    generation: number,
  ): Promise<Device> {
    mkdirSync(dataDir, { recursive: true });
    const device = new Device(binary, dataDir, generation);
    await device.rpc("phone.start", { account });
    device.#identity = LocalConnection.assert(
      JSON.parse(
        await device.rpc<string>("open", {
          dir: dataDir,
          dispatchWaitMs: DISPATCH_WAIT_MS,
        }),
      ),
    );
    return device;
  }

  /** The connection the runtime opened: network, connection id and this open's generation. */
  get identity(): LocalConnection {
    if (this.#identity === undefined) throw new Error("the device is not open");
    return this.#identity;
  }

  #read(line: string): void {
    if (!line.startsWith(LINE_PREFIX)) return;
    const message = JSON.parse(line.slice(LINE_PREFIX.length)) as Reply;
    if (message.event !== undefined) {
      for (const listener of this.#listeners.get(message.event) ?? [])
        listener(message.payload ?? "");
      return;
    }
    const entry = this.#pending.get(message.id ?? 0);
    this.#pending.delete(message.id ?? 0);
    if (message.error !== undefined) entry?.reject(new Error(message.error));
    else entry?.resolve(message.result);
  }

  #log(line: string): void {
    if (!line.startsWith("{")) return;
    try {
      this.logs.push(JSON.parse(line) as DeviceLog);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }

  #fail(reason: string): void {
    this.#dead ??= new Error(reason);
    for (const entry of this.#pending.values()) entry.reject(this.#dead);
    this.#pending.clear();
  }

  /** One call of the device process: the operation and its arguments, answered with its result. */
  rpc<T>(op: string, args: r<Record<string, unknown>> = {}): Promise<T> {
    if (this.#dead !== null) return Promise.reject(this.#dead);
    const id = this.#nextId++;
    const answered = new Promise<unknown>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
    });
    void this.#child.stdin.write(`${JSON.stringify({ id, op, args })}\n`);
    void this.#child.stdin.flush();
    return answered as Promise<T>;
  }

  #loginCalls(): LoginCalls {
    const status = async (op: string, args: r<Record<string, unknown>>) =>
      WhatsAppLoginStatus.assert(JSON.parse(await this.rpc<string>(op, args)));
    return {
      open: () => Promise.resolve(this.identity),
      start: async (connection) => ({
        attemptId: (await status("startWhatsAppPhoneLogin", { ...connection }))
          .attemptId,
      }),
      next: (connection, attemptId) =>
        status("nextWhatsAppPhoneLoginStep", { ...connection, attemptId }),
      submitPhone: async (connection, attemptId, phoneNumber) => {
        await this.rpc("submitWhatsAppPhoneNumber", {
          ...connection,
          attemptId,
          phoneNumber,
        });
      },
      cancel: async (connection, attemptId) => {
        await this.rpc("cancelWhatsAppPhoneLogin", {
          ...connection,
          attemptId,
        });
      },
    };
  }

  /** Each content-free log line of the sync service with this event name, oldest first. */
  logged(event: string): DeviceLog[] {
    return this.logs.filter((entry) => entry.event === event);
  }

  /**
   * Starts the sync service as the native module does: the session and the installation id, which the module
   * reads from the keychain itself, and the phone's model, stay on the device.
   */
  startSync(
    origin: string,
    appVersion: string,
    keychain: r<{ session: string; installation: string; model: string }>,
  ) {
    return this.rpc("startSync", {
      config: JSON.stringify({
        origin,
        appVersion,
        timezone: "UTC",
        session: keychain.session,
        installation: keychain.installation,
        model: keychain.model,
      }),
    });
  }

  stopSync() {
    return this.rpc("stopSync");
  }

  listLinkedAccounts(): Promise<string> {
    return this.rpc("listLinkedAccounts", {
      connectionId: this.identity.connectionId,
      generation: this.identity.generation,
      afterAccountId: "",
      limit: 100,
    });
  }

  /** Counts of what the runtime holds: local events (messages) and the portals with a room (chats). */
  stats() {
    return this.rpc<{ events: number; portals: number }>("stats");
  }

  /** The owner types the pairing code under Linked devices. */
  enterCode(code: string) {
    return this.rpc("phone.enterCode", { code });
  }

  /** One payload of the first history sync. */
  sendHistory(plan: r<HistoryPlan>, payload: number) {
    return this.rpc("phone.sendHistory", { plan, payload });
  }

  /** A message from a contact, arriving while the companion is connected. */
  receive(conversation: string, id: string, text: string) {
    return this.rpc("phone.receive", { conversation, id, text });
  }

  /** The phone's network away (true) or back (false). */
  offline(offline: boolean) {
    return this.rpc("phone.offline", { offline });
  }

  /** kill -9 of the runtime: no close, no flush. */
  async kill(): Promise<void> {
    this.#child.kill("SIGKILL");
    await this.#child.exited;
  }

  /** A clean stop: the runtime closes, then the process ends. */
  async stop(): Promise<void> {
    if (this.#dead !== null) return;
    await this.rpc("close").catch(() => undefined);
    void this.#child.stdin.end();
    const done = await Promise.race([
      this.#child.exited.then(() => true),
      Bun.sleep(STOP_GRACE_MS).then(() => false),
    ]);
    if (!done) this.#child.kill("SIGKILL");
    await this.#child.exited;
  }

  /** The directory the connector's database lives in. */
  get directory(): string {
    return this.#dir;
  }
}
