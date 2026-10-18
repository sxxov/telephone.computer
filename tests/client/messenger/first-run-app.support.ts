import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  ApiError,
  createApiClient,
  type ApiClient,
  type ApiEvent,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import { createE2eSignIn } from "../../../packages/client/messenger/src/auth/e2e-sign-in";
import {
  createSessionCookies,
  type SecretStore,
} from "../../../packages/client/messenger/src/auth/session";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { signInWithProvider } from "../../../packages/client/messenger/src/features/account/sign-in";
import {
  WhatsAppLogin,
  type PairingCodeDisplay,
  type WhatsAppLoginRuntime,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-login";
import { systemTimers } from "../../../packages/client/messenger/src/timers";
import type { StuckReport } from "../../../packages/client/messenger/src/stuck";
import { fileSqliteDriver } from "./sqlite-driver";

// The messenger app of the first-run scenario, without React Native: the app's own TypeScript modules for the
// session, the API client, sign-in, the WhatsApp login and the local database (shell.ts has the rest), over a
// keychain and an installation id that are files, so they outlive a kill of the app as the real ones do.

/** The app version the stack accepts (app.config.ts). */
const APP_VERSION = "0.1.0";

/** A keychain in a file: expo-secure-store's parts the session needs. */
class FileKeychain implements SecretStore {
  readonly #path: string;
  constructor(path: string) {
    this.#path = path;
  }
  #read(): Record<string, string> {
    return existsSync(this.#path)
      ? (JSON.parse(readFileSync(this.#path, "utf8")) as Record<string, string>)
      : {};
  }
  async getItemAsync(key: string): Promise<string | null> {
    return this.#read()[key] ?? null;
  }
  async setItemAsync(key: string, value: string): Promise<void> {
    writeFileSync(
      this.#path,
      JSON.stringify({ ...this.#read(), [key]: value }),
    );
  }
  async deleteItemAsync(key: string): Promise<void> {
    const items = this.#read();
    delete items[key];
    writeFileSync(this.#path, JSON.stringify(items));
  }
}

/** The key the session's cookies are kept under in the keychain (auth/session.ts), which native code reads itself. */
function sessionKey(origin: string): string {
  return `telephone-computer_session_${new URL(origin).host.replace(/[^A-Za-z0-9._-]/g, "_")}`;
}

/** This phone's installation id (data/installation.ts), made on first use. */
export type Installation = {
  readonly read: () => Promise<string>;
  readonly forget: () => Promise<void>;
  readonly model?: string;
};

/** The installation id in a file, which outlives a kill of the app as the keychain item does. */
function fileInstallation(path: string, model: string): Installation {
  return {
    model,
    read: async () => {
      if (!existsSync(path))
        writeFileSync(path, `phone-${crypto.randomUUID()}`);
      return readFileSync(path, "utf8");
    },
    forget: async () => {
      rmSync(path, { force: true });
    },
  };
}

// Bun's fetch takes a mutable RequestInit and does not write it.
const fetchApi: ApiFetch = (url, init) =>
  fetch(url, init as Parameters<typeof fetch>[1]);

/** Whether an error is the API client's: an answer the app cannot use (a 5xx, an unreadable body). */
export const isApiError = (error: unknown): error is ApiError =>
  error instanceof ApiError;

/**
 * One phone's app on `directory`, which holds its keychain, installation id and local database across kills.
 * A kill of the app is `close` and a new `App.create` on the same directory.
 */
export class App {
  readonly origin: string;
  readonly appVersion = APP_VERSION;
  readonly client: ApiClient;
  readonly installation: Installation;
  readonly db: SqliteConnection;
  /** The API's answers the client told the app about (a session that ended, an app too old). */
  readonly events: ApiEvent[] = [];
  /** What the app would send to Sentry. */
  readonly reports: unknown[] = [];
  /** The waits that went past their budget, as `setup.stuck` would carry them (content-free). */
  readonly stuck: StuckReport[] = [];
  /** What the WhatsApp login asked of the platform's pairing display (M11). */
  readonly displayCalls: string[] = [];
  readonly #keychain: SecretStore;
  readonly #signInUrl: string;

  private constructor(
    stack: r<{ origin: string; signInUrl: string }>,
    directory: string,
    db: SqliteConnection,
  ) {
    this.origin = stack.origin;
    this.#signInUrl = stack.signInUrl;
    this.db = db;
    this.#keychain = new FileKeychain(join(directory, "keychain.json"));
    this.client = createApiClient({
      origin: this.origin,
      appVersion: APP_VERSION,
      fetch: fetchApi,
      cookies: createSessionCookies(this.#keychain, this.origin, Date.now),
      onEvent: (event) => void this.events.push({ ...event }),
    });
    this.installation = fileInstallation(
      join(directory, "installation-id"),
      "Pixel 8",
    );
  }

  static async create(
    stack: r<{ origin: string; signInUrl: string }>,
    directory: string,
  ): Promise<App> {
    mkdirSync(join(directory, "local"), { recursive: true });
    const db = await openLocalDatabase(
      fileSqliteDriver(join(directory, "local")),
    );
    return new App(stack, directory, db);
  }

  report = (error: unknown): void => void this.reports.push(error);

  /** Signs in through the fake Google with the app's own sign-in code. */
  signIn() {
    return signInWithProvider(
      this.client,
      "google",
      createE2eSignIn(this.#signInUrl, (url: string) => fetch(url)),
    );
  }

  /** One call of the API's `/v2/me`, as the app makes it to learn who is signed in. */
  me() {
    return this.client.call(routes.me, undefined);
  }

  /** The signed-in account's id, or null when the API does not know the session. */
  async userId(): Promise<string | null> {
    const me = await this.me();
    return me.kind === "response" ? me.body.userId : null;
  }

  /**
   * What native code reads from the keychain to start the sync service: the API session, and this phone's
   * installation id, which is made on first use (data/installation.ts). Null while there is no session.
   */
  async keychain(): Promise<{
    session: string;
    installation: string;
    model: string;
  } | null> {
    const session = await this.session();
    if (session === null) return null;
    return {
      session,
      installation: await this.installation.read(),
      model: this.installation.model ?? "",
    };
  }

  /** The keychain record of the API session, which native code hands the sync service. */
  session(): Promise<string | null> {
    return this.#keychain.getItemAsync(sessionKey(this.origin));
  }

  /** Puts a session record in the keychain that the API does not know: a stale one left from an earlier install. */
  async seedStaleSession(): Promise<void> {
    const expiresAt = Date.now() + 24 * 3600 * 1000;
    await this.#keychain.setItemAsync(
      sessionKey(this.origin),
      JSON.stringify({
        "better-auth.session_token": { value: "stale.session", expiresAt },
        "__Secure-better-auth.session_token": {
          value: "stale.session",
          expiresAt,
        },
      }),
    );
  }

  /** The app's WhatsApp login over the device's runtime; `linked` runs once the account is linked. */
  whatsAppLogin(login: r<WhatsAppLoginRuntime>, linked: () => void) {
    const display: PairingCodeDisplay = {
      start: async () => {
        this.displayCalls.push("start");
        return { presentation: "live_activity" };
      },
      watch: () => ({ remove: () => undefined }),
      show: async () => {
        this.displayCalls.push("show");
        return { presentation: "live_activity" };
      },
      end: async () => void this.displayCalls.push("end"),
      openWhatsApp: async () => ({ opened: true }),
    };
    return new WhatsAppLogin(
      login,
      linked,
      this.report,
      display,
      systemTimers,
      (report) => void this.stuck.push({ ...report }),
    );
  }

  async close(): Promise<void> {
    await this.db.closeAsync();
  }
}
