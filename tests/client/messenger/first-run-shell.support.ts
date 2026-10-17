import type { LocalConnection } from "@common/contracts/connector";
import type { ChatSummary } from "@common/contracts/native/read-model";
import { ArkErrors } from "arktype";
import type { NativeBridgeModule } from "../../../packages/client/messenger/src/native/bridge";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { applyChange } from "../../../packages/client/messenger/src/features/change-feed/apply";
import { ChangeCursors } from "../../../packages/client/messenger/src/features/change-feed/cursors";
import { ChangeFeed } from "../../../packages/client/messenger/src/features/change-feed/feed";
import {
  resumeOnForeground,
  resumeSync,
  selectionHints,
} from "../../../packages/client/messenger/src/features/sync/resume";
import { runSync } from "../../../packages/client/messenger/src/features/sync/start";
import type { AppStateEvents } from "../../../packages/client/messenger/src/api/foreground";
import type { Device } from "../../support/first-run/device";
import { queryHarness } from "./query.support";
import type { App } from "./first-run-app.support";

// What the app does with the account, the device and the API once it is running, as the app's hooks do it:
// useDeviceSync (the checklist's start and foreground triggers, the hint that resumes the sync service, the
// service's start) and useChangeFeed (a read of the change feed at start and on each foreground). The hooks
// themselves are React; each call below is the app's own function (features/sync/start.ts, resume.ts and the
// change feed's), in the order the hooks run them (features/sync/api.ts). The sync service starts for the open
// runtime right after sign-in, linked or not, and registers the phone itself: the device fact of its setup
// checklist (C131) is the only registration. The reads and writes a person's taps make are in
// first-run-flows.support.ts.

/** How long the change feed may take to read one page (limits.ts of the app). */
const FEED_PAGE_TIMEOUT_MS = 15_000;

export class Shell {
  readonly app: r<App>;
  readonly device: r<Device>;
  readonly bridge: ReturnType<typeof createReadModel>["bridge"];
  readonly #cache = queryHarness().client();
  // The part of React Native's AppState the app listens to: the shell moves it to "active" itself.
  readonly #appStates = new Set<(state: string) => void>();
  readonly #appState: AppStateEvents = {
    addEventListener: (_type: "change", listener: (state: string) => void) => {
      this.#appStates.add(listener);
      return { remove: () => void this.#appStates.delete(listener) };
    },
  };
  #stops: (() => void)[] = [];
  #sync: AbortController | null = null;
  #feed: ChangeFeed | null = null;

  constructor(app: r<App>, device: r<Device>) {
    this.app = app;
    this.device = device;
    this.bridge = createReadModel(device.native as NativeBridgeModule).bridge;
  }

  /** Every open connector's connection: the app opens one runtime for WhatsApp, linked or not. */
  get connections(): readonly r<LocalConnection>[] {
    return [{ ...this.device.identity }];
  }

  /**
   * `runSync`, the app's own start: the installation id is made first, then the service starts for each open
   * connection while signed in, and stops on sign-out. The native module hands the service the keychain's
   * session and installation id itself. Starting again with the same session is a no-op in Go.
   */
  async #runSync(signedIn: boolean): Promise<void> {
    this.#sync?.abort();
    const abort = new AbortController();
    this.#sync = abort;
    await runSync(
      {
        runtime: {
          startSync: async () => {
            const keychain = await this.app.keychain();
            if (keychain === null)
              throw new Error("no session in the keychain");
            await this.device.startSync(
              this.app.origin,
              this.app.appVersion,
              keychain,
            );
          },
          stopSync: () => this.device.stopSync().then(() => undefined),
        },
        installationId: () => this.app.installation.read(),
        origin: this.app.origin,
        appVersion: this.app.appVersion,
        report: this.app.report,
      },
      this.connections,
      signedIn,
      abort.signal,
    );
  }

  /**
   * The app opens: the checklist is woken as at a start, the service is started and the change feed read
   * while there is a session, and the service is stopped when there is none.
   */
  async signedIn(): Promise<void> {
    this.stop();
    this.#stops.push(
      selectionHints.subscribe(() => {
        void resumeSync(this.bridge, this.connections, this.app.report);
      }),
      resumeOnForeground(
        this.#appState,
        this.bridge,
        this.connections,
        this.app.report,
      ),
    );
    const userId = await this.app.userId();
    if (userId === null) return this.#runSync(false);
    const feed = this.#feedFor(userId);
    this.#feed = feed;
    await Promise.all([
      this.#runSync(true),
      feed.read().catch(this.app.report),
    ]);
  }

  #feedFor(userId: string): ChangeFeed {
    return new ChangeFeed({
      client: this.app.client,
      cursors: new ChangeCursors(async () => this.app.db),
      scope: { origin: this.app.origin, ownerId: userId },
      pageTimeoutMs: FEED_PAGE_TIMEOUT_MS,
      apply: (change) =>
        applyChange(
          this.#cache,
          { client: this.app.client, userId, wake: selectionHints.emit },
          change,
        ),
    });
  }

  /** A WhatsApp account was linked: the service already runs, and the hook starts it again (a no-op in Go). */
  linked(): Promise<void> {
    return this.#runSync(true);
  }

  /** The app returns to the foreground: the checklist is woken and the change feed is read again. */
  async foreground(): Promise<void> {
    for (const listener of [...this.#appStates]) listener("active");
    await this.#feed?.read().catch(this.app.report);
  }

  /** The checklist the sync service keeps, as the app reads it (`readSetupStatus`). */
  async setupFacts() {
    const status = await this.bridge.readSetupStatus(handleOf(this.device));
    if (status instanceof ArkErrors || !("facts" in status))
      throw new Error("the setup checklist was unreadable");
    return status.facts;
  }

  stop(): void {
    for (const stop of this.#stops.splice(0)) stop();
    this.#sync?.abort();
  }
}

/** The native handle of the open connection, which every bridge call carries. */
export function handleOf(device: r<Pick<Device, "identity">>) {
  return {
    network: device.identity.network,
    connectionId: device.identity.connectionId,
    generation: device.identity.generation,
  };
}

/** The identity of a chat on this phone, as registration and Space creation name it. */
export function chatIdentity(chat: r<ChatSummary>) {
  return {
    chatKey: chat.chatKey,
    chat: {
      network: chat.network,
      accountId: chat.accountId,
      conversationId: chat.conversationId,
    },
  };
}
