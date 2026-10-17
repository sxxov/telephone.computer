import type { SpaceUsage } from "@common/contracts/http/usage";
import type { ReadSyncStatusResponse } from "@common/contracts/native/sync";
import { afterEach, expect, test } from "bun:test";
import { applyChange } from "../../../packages/client/messenger/src/features/change-feed/apply";
import {
  controlSpaceHistory,
  readSpaceUsage,
  usageKey,
} from "../../../packages/client/messenger/src/features/sync/usage-requests";
import {
  deviceSync,
  usageStatus,
} from "../../../packages/client/messenger/src/features/sync/usage-status";
import { scriptedClient } from "./api.support";
import { queryHarness, type TestQueryClient } from "./query.support";

// A Space's usage and the controls on its history, as the app reads and calls them (BP-04, C134): the usage read, the
// three calls, the cache key a `group_usage` entry refreshes, and the status model BP-05 draws from the Space's
// usage and the device's sync status.

const USER = "user-a";
const GROUP = "group-1";
const harness = queryHarness();
afterEach(() => harness.reset());

const json = (body: unknown, status = 200) => Response.json(body, { status });

function usage(overrides: r<Partial<SpaceUsage>> = {}): SpaceUsage {
  return {
    kind: "usage",
    resetsAt: "2026-11-01T00:00:00.000Z",
    quota: 50_000,
    quotaLeft: 40_000,
    liveUsed: 1_000,
    historyUsed: 9_000,
    giftTotal: 10_000,
    giftLeft: 1_000,
    historyLimit: 25_000,
    continued: false,
    canContinue: true,
    historyState: "running",
    ...overrides,
  };
}

function status(
  overrides: r<Partial<ReadSyncStatusResponse>> = {},
): ReadSyncStatusResponse {
  return {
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
    ...overrides,
  };
}

const idle = deviceSync([status()]);
const busy = deviceSync([status({ working: 2, queued: 5 })]);

test("the usage read asks the Space's usage route and answers the contract's body", async () => {
  const server = scriptedClient(() => json(usage()));
  expect(await readSpaceUsage(server.client, GROUP)).toEqual(usage());
  expect(
    server.sent.map((sent) => [sent.method, new URL(sent.url).pathname]),
  ).toEqual([["GET", `/v2/groups/${GROUP}/usage`]]);
});

test("continue, pause and resume are one POST each to the Space and answer its usage after the change", async () => {
  const server = scriptedClient((url) =>
    json(
      usage({
        historyState: url.pathname.endsWith("/pause")
          ? "manual_paused"
          : "running",
        continued: url.pathname.endsWith("/continue"),
      }),
    ),
  );
  expect(
    (await controlSpaceHistory(server.client, GROUP, "continue")).continued,
  ).toBe(true);
  expect(
    (await controlSpaceHistory(server.client, GROUP, "pause")).historyState,
  ).toBe("manual_paused");
  expect(
    (await controlSpaceHistory(server.client, GROUP, "resume")).historyState,
  ).toBe("running");
  expect(
    server.sent.map((sent) => [sent.method, new URL(sent.url).pathname]),
  ).toEqual([
    ["POST", `/v2/groups/${GROUP}/history/continue`],
    ["POST", `/v2/groups/${GROUP}/history/pause`],
    ["POST", `/v2/groups/${GROUP}/history/resume`],
  ]);
});

test("a member who may not continue, or who is not in the Space, is refused, and a body the app cannot read throws", async () => {
  const refused = scriptedClient(() => json({ kind: "not_authorized" }, 403));
  await expect(
    controlSpaceHistory(refused.client, GROUP, "continue"),
  ).rejects.toThrow("Space usage not authorized");
  await expect(readSpaceUsage(refused.client, GROUP)).rejects.toThrow(
    "Space usage not authorized",
  );
  const garbled = scriptedClient(() => json({ kind: "usage" }));
  await expect(readSpaceUsage(garbled.client, GROUP)).rejects.toThrow();
});

test("a group_usage entry for the Space refreshes its usage and nobody else's", async () => {
  const cache: TestQueryClient & {
    getQueryState(
      key: readonly unknown[],
    ): { isInvalidated: boolean } | undefined;
  } = harness.client() as never;
  const keys = {
    group1: usageKey(USER, "group-1"),
    group2: usageKey(USER, "group-2"),
    otherUser: usageKey("user-b", "group-1"),
  };
  for (const key of Object.values(keys)) cache.setQueryData(key, () => usage());
  let woken = 0;
  const server = scriptedClient(() => json({}));
  await applyChange(
    cache,
    { client: server.client, userId: USER, wake: () => void woken++ },
    { kind: "changes", items: [{ kind: "group_usage", groupId: "group-1" }] },
  );
  const stale = (key: readonly unknown[]) =>
    cache.getQueryState(key)?.isInvalidated;
  expect([
    stale(keys.group1),
    stale(keys.group2),
    stale(keys.otherUser),
  ]).toEqual([true, false, false]);
  // The sync services' parked history hears it too.
  expect(woken).toBe(1);
});

test("the device's sync adds up its connections: it runs when any does, and the chats waiting on each answer add up", () => {
  expect(
    deviceSync([
      status({
        working: 1,
        historyPaused: 2,
        quotaExhausted: 0,
        notEntitled: 1,
      }),
      status({
        state: "stopped",
        working: 3,
        historyPaused: 1,
        quotaExhausted: 4,
      }),
    ]),
  ).toEqual({
    running: true,
    working: 4,
    historyPaused: 3,
    quotaExhausted: 4,
    notEntitled: 1,
  });
  expect(deviceSync([])).toEqual({
    running: false,
    working: 0,
    historyPaused: 0,
    quotaExhausted: 0,
    notEntitled: 0,
  });
});

test("a Space whose history runs is up to date when the phone has nothing ready and analysing when it does", () => {
  expect(usageStatus(usage(), idle)).toMatchObject({
    state: "up_to_date",
    action: null,
    upgrade: false,
  });
  expect(usageStatus(usage(), busy)?.state).toBe("analysing");
  // A phone whose service is stopped works on nothing, whatever it has queued.
  expect(
    usageStatus(
      usage(),
      deviceSync([status({ state: "signed_out", working: 3 })]),
    )?.state,
  ).toBe("up_to_date");
  // The figures are the Space's: history's budget is the gift and its share of the quota.
  expect(usageStatus(usage(), idle)?.figures).toEqual({
    quota: 50_000,
    quotaLeft: 40_000,
    historyUsed: 9_000,
    historyBudget: 35_000,
    resetsAt: "2026-11-01T00:00:00.000Z",
  });
});

test("a Space that paused its history itself offers continue to those who may, whatever the phone is doing", () => {
  const paused = usage({ historyState: "auto_paused", historyUsed: 35_000 });
  expect(usageStatus(paused, busy)).toMatchObject({
    state: "auto_paused",
    action: "continue",
    upgrade: false,
  });
  expect(usageStatus({ ...paused, canContinue: false }, idle)).toMatchObject({
    state: "auto_paused",
    action: null,
  });
});

test("a member's own pause offers resume, and a Space out of messages offers an upgrade and no resume", () => {
  expect(
    usageStatus(usage({ historyState: "manual_paused" }), busy),
  ).toMatchObject({
    state: "manually_paused",
    action: "resume",
  });
  expect(
    usageStatus(
      usage({ historyState: "exhausted", quotaLeft: 0, giftLeft: 0 }),
      busy,
    ),
  ).toMatchObject({ state: "exhausted", action: null, upgrade: true });
});

test("the chats waiting on a pause or on the Space's messages are counted for the screens, and a Space not read yet has no status", () => {
  const waiting = deviceSync([
    status({ historyPaused: 3, quotaExhausted: 2, notEntitled: 7 }),
  ]);
  // Chats no paid group funds are not waiting on this Space.
  expect(
    usageStatus(usage({ historyState: "auto_paused" }), waiting)?.waiting,
  ).toBe(5);
  expect(usageStatus(undefined, waiting)).toBeNull();
});
