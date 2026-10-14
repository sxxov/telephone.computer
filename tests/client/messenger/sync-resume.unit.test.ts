import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  registrationHints,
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
  notEntitled: 0,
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
  const stop = registrationHints.subscribe(() => {
    hinted.push(
      resumeSync(bridge, [linked("instagram"), linked("whatsapp")], (error) =>
        reported.push(error),
      ),
    );
  });
  // Nothing asks the services anything until a registration commits.
  expect(fake.calls).toEqual([]);
  registrationHints.emit();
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
  registrationHints.emit();
  expect(hinted).toHaveLength(1);
  expect(fake.calls).toHaveLength(2);
});
