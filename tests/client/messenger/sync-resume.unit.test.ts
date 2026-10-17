import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import type { AppStateEvents } from "../../../packages/client/messenger/src/api/foreground";
import {
  selectionHints,
  resumeOnForeground,
  resumeSync,
} from "../../../packages/client/messenger/src/features/sync/resume";
import {
  createNativeBridge,
  type NativeBridgeModule,
} from "../../../packages/client/messenger/src/native/bridge";
import { connection } from "./read-model.support";

type Call = { network: string; method: string; request: unknown };

const resumed = {
  state: "running",
  queued: 1,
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

/** A native module whose `stale` network's connector has closed. */
function fakeNative(stale: string): {
  native: NativeBridgeModule;
  calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    native: {
      call: async (network: string, method: string, request: string) => {
        calls.push({ network, method, request: JSON.parse(request) });
        if (network === stale)
          throw new Error("stale or foreign local connector handle");
        return JSON.stringify(resumed);
      },
      addListener: () => ({ remove: () => undefined }),
    },
  };
}

const linked = (network: LocalConnection["network"]): LocalConnection => ({
  version: 1,
  ...connection(network),
});

test("a committed registration wakes the sync service of every linked connection, once", async () => {
  const fake = fakeNative("instagram");
  const bridge = createNativeBridge(fake.native);
  const reported: unknown[] = [];
  const hinted: Promise<void>[] = [];
  const stop = selectionHints.subscribe(() => {
    hinted.push(
      resumeSync(bridge, [linked("instagram"), linked("whatsapp")], (error) =>
        reported.push(error),
      ),
    );
  });
  // Nothing asks the services anything until a registration commits.
  expect(fake.calls).toEqual([]);
  selectionHints.emit();
  await Promise.all(hinted);
  expect(fake.calls).toEqual([
    {
      network: "instagram",
      method: "resumeSync",
      request: connection("instagram"),
    },
    {
      network: "whatsapp",
      method: "resumeSync",
      request: connection("whatsapp"),
    },
  ]);
  // A closed connector's hint fails alone and is reported.
  expect(reported).toHaveLength(1);

  stop();
  selectionHints.emit();
  expect(hinted).toHaveLength(1);
  expect(fake.calls).toHaveLength(2);
});

function fakeAppState() {
  const listeners = new Set<(state: string) => void>();
  const appState: AppStateEvents = {
    addEventListener: (_type: "change", listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
  };
  return {
    appState,
    emit: (state: string) => {
      for (const listener of listeners) listener(state);
    },
    listening: () => listeners.size,
  };
}

test("every open connection's service is woken at start and on each return to the foreground, and not by anything else", async () => {
  const fake = fakeNative("instagram");
  const bridge = createNativeBridge(fake.native);
  const app = fakeAppState();
  const reported: unknown[] = [];
  // No chat app is linked on any of them: the service runs for all (C131).
  const open = [linked("whatsapp"), linked("instagram")];
  const stop = resumeOnForeground(app.appState, bridge, open, (error) =>
    reported.push(error),
  );
  const woken = () => fake.calls.map((call) => call.network);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  await settle();
  expect(woken()).toEqual(["whatsapp", "instagram"]);
  expect(fake.calls.every((call) => call.method === "resumeSync")).toBe(true);
  // Leaving the app wakes nothing; coming back does, once for each.
  app.emit("inactive");
  app.emit("background");
  await settle();
  expect(fake.calls).toHaveLength(2);
  app.emit("active");
  await settle();
  expect(woken()).toEqual(["whatsapp", "instagram", "whatsapp", "instagram"]);
  // A connector that closed fails alone each time, and is reported.
  expect(reported).toHaveLength(2);
  // Stopped (the connections changed or the app unmounted): the listener is gone.
  stop();
  app.emit("active");
  await settle();
  expect(fake.calls).toHaveLength(4);
  expect(app.listening()).toBe(0);
});
