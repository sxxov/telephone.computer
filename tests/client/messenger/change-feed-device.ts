import { type } from "arktype";
import { createInterface } from "node:readline";
import {
  createApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import {
  onStartAndForeground,
  type AppStateEvents,
} from "../../../packages/client/messenger/src/api/foreground";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import {
  applyChange,
  type FeedChange,
} from "../../../packages/client/messenger/src/features/change-feed/apply";
import { ChangeCursors } from "../../../packages/client/messenger/src/features/change-feed/cursors";
import { ChangeFeed } from "../../../packages/client/messenger/src/features/change-feed/feed";
import {
  resumeSync,
  selectionHints,
} from "../../../packages/client/messenger/src/features/sync/resume";
import { createNativeBridge } from "../../../packages/client/messenger/src/native/bridge";
import { queryHarness } from "./query.support";
import { fileSqliteDriver } from "./sqlite-driver";

// The app's side of the change feed on one phone, for the sync service's
// integration test (connector-runtime/go/sync/feed_integration_test.go). It
// runs the app's feed reader, appliers, local database and `resumeSync` hint
// against the real API; only React Native and the gomobile bridge are
// replaced: AppState is read from stdin, one state per line, and each native
// call the app makes is written to stdout as a JSON line for the Go test,
// which runs the sync service, to act on. Nothing here holds message content.

const Config = type({
  origin: "string",
  // The session's Cookie header, as the Go test signed it in.
  cookie: "string",
  directory: "string",
  connection: {
    network: "'whatsapp' | 'instagram' | 'facebook_messenger'",
    connectionId: "string",
    generation: "string",
  },
});

const config = Config.assert(JSON.parse(process.env.CHANGE_FEED_DEVICE ?? ""));

function emit(line: r<Record<string, unknown>>): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

// The status a running service answers; the Go test acts on the call itself.
const running = {
  state: "running",
  queued: 0,
  historyRuns: 0,
  failed: 0,
  synced: 0,
  locksHeld: 0,
  waitingForLock: 0,
  working: 0,
  notEntitled: 0,
  quotaExhausted: 0,
  historyPaused: 0,
  lastSyncedAt: null,
  lastError: null,
};

const bridge = createNativeBridge({
  call: async (network: string, method: string, request: string) => {
    emit({ call: method, network, request: JSON.parse(request) as unknown });
    return JSON.stringify(running);
  },
  addListener: () => ({ remove: () => undefined }),
});

const store = new Map<string, string>();
const cookies = createSessionCookies(
  {
    getItemAsync: async (key: string) => store.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      store.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      store.delete(key);
    },
  },
  config.origin,
  Date.now,
);
for (const pair of config.cookie.split("; ")) await cookies.update(pair);

// Bun's fetch takes a mutable RequestInit and does not write it.
const fetchApi: ApiFetch = (url, init) =>
  fetch(url, init as Parameters<typeof fetch>[1]);
const client = createApiClient({
  origin: config.origin,
  appVersion: "1.2.3",
  fetch: fetchApi,
  cookies,
  onEvent: (event) => emit({ event: "api", kind: event.kind }),
});

const db = await openLocalDatabase(fileSqliteDriver(config.directory));
const me = await client.call(routes.me, undefined);
if (me.kind !== "response") throw new Error(`Not signed in: ${me.kind}`);
const userId = me.body.userId;

// As useDeviceSync: each hint asks every linked connection's service.
selectionHints.subscribe(() => {
  void resumeSync(
    bridge,
    [{ version: 1, ...config.connection }],
    (error: unknown) => emit({ event: "hint_failed", message: String(error) }),
  );
});

const cache = queryHarness().client();
const feed = new ChangeFeed({
  client,
  cursors: new ChangeCursors(async () => db),
  scope: { origin: config.origin, ownerId: userId },
  pageTimeoutMs: 15_000,
  apply: (change: r<FeedChange>) => {
    emit({
      event: "applied",
      kinds:
        change.kind === "reset"
          ? ["reset"]
          : change.items.map((item: r<{ kind: string }>) => item.kind),
    });
    return applyChange(
      cache,
      { client, userId, wake: selectionHints.emit },
      change,
    );
  },
});

const listeners = new Set<(state: string) => void>();
const appState: AppStateEvents = {
  addEventListener: (_type: "change", listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => void listeners.delete(listener) };
  },
};

// As useChangeFeed: read at start and on each return to the foreground.
onStartAndForeground(appState, () => {
  feed.read().then(
    () => emit({ event: "read", outcome: "done" }),
    (error: unknown) =>
      emit({ event: "read", outcome: "failed", message: String(error) }),
  );
});

for await (const line of createInterface({ input: process.stdin }))
  for (const listener of listeners) listener(line.trim());
await db.closeAsync();
process.exit(0);
