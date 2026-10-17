import { afterEach, expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import type { SetupFact } from "@common/contracts/native/setup";
import {
  importCoverageKey,
  readImportCoverage,
} from "../../../packages/client/messenger/src/features/sync/coverage";
import {
  allSetMemoryProgress,
  spaceMemoryProgress,
} from "../../../packages/client/messenger/src/features/sync/memory-progress";
import { queryHarness } from "./query.support";
import { connection } from "./read-model.support";

// Memory reading progress (C131): messages read of messages found, from the
// import coverage, on the Space screen and in FTUE11 (only when a Space was
// created).

const harness = queryHarness();
afterEach(() => harness.reset());

const coverage = (
  rest: Partial<ReadImportCoverageResponse> = {},
): ReadImportCoverageResponse => ({
  discovered: 0,
  fetched: 0,
  processed: 0,
  failed: 0,
  unavailable: 0,
  ...rest,
});

const active = (
  ...coverages: readonly (ReadImportCoverageResponse | undefined)[]
) => spaceMemoryProgress("active", coverages);

const spaceFact = (
  state: SetupFact["state"],
  code: string | null,
): SetupFact => ({
  fact: "space_active",
  state,
  code,
  since: "2026-10-17T08:00:00Z",
  budgetMs: 0,
  stuck: false,
  counts: [],
});

test("a Space part-way shows how many of its messages were read", () => {
  const progress = active(coverage({ discovered: 18_000, processed: 1240 }));
  expect(progress).toMatchObject({
    state: "reading",
    read: 1240,
    found: 18_000,
    unread: 0,
    text: "1,240 of 18,000 messages read",
    note: null,
  });
  expect(progress?.fraction).toBeCloseTo(1240 / 18_000, 5);
});

test("nothing found yet is waiting, not done, and the same before the coverage answers", () => {
  for (const waiting of [
    active(coverage()),
    active(undefined),
    active(),
    active(undefined, coverage()),
  ])
    expect(waiting).toMatchObject({
      state: "waiting",
      read: 0,
      found: 0,
      fraction: 0,
      text: "Looking for messages to read",
      note: null,
    });
});

test("every message found read is done, and says so in the same words", () => {
  expect(
    active(coverage({ discovered: 18_000, processed: 18_000 })),
  ).toMatchObject({
    state: "done",
    fraction: 1,
    text: "18,000 of 18,000 messages read",
  });
  expect(active(coverage({ discovered: 1, processed: 1 }))?.text).toBe(
    "1 of 1 message read",
  );
});

test("messages that failed or could not be supplied are named, never counted as read, and still finish the reading", () => {
  const progress = active(
    coverage({
      discovered: 100,
      processed: 88,
      failed: 8,
      unavailable: 4,
    }),
  );
  expect(progress).toMatchObject({
    state: "done",
    read: 88,
    unread: 12,
    fraction: 1,
    text: "88 of 100 messages read",
    note: "12 messages could not be read",
  });
  expect(
    active(coverage({ discovered: 100, processed: 99, failed: 1 }))?.note,
  ).toBe("1 message could not be read");
  // Counts that overshoot never push the reading past what was found.
  expect(
    active(coverage({ discovered: 10, processed: 10, failed: 5 })),
  ).toMatchObject({ read: 10, unread: 0, fraction: 1, note: null });
});

test("several connections add up, and one that has not answered counts for nothing", () => {
  const progress = active(
    coverage({ discovered: 128, processed: 94 }),
    undefined,
    coverage({ discovered: 36, processed: 36, failed: 2 }),
  );
  expect(progress).toMatchObject({
    state: "reading",
    read: 130,
    found: 164,
    unread: 0,
    text: "130 of 164 messages read",
  });
  expect(progress?.fraction).toBeCloseTo(130 / 164, 5);
  // One connection done and another still working is still reading.
  expect(
    active(
      coverage({ discovered: 5, processed: 5 }),
      coverage({ discovered: 5, processed: 1 }),
    )?.state,
  ).toBe("reading");
});

test("the Space screen shows the reading only while the Space is active", () => {
  const counted = [coverage({ discovered: 10, processed: 4 })];
  expect(spaceMemoryProgress("active", counted)?.text).toBe(
    "4 of 10 messages read",
  );
  for (const status of ["provisioning", "paused", "expired"] as const)
    expect(spaceMemoryProgress(status, counted)).toBeNull();
});

test("FTUE11 shows the reading only when a Space was created", () => {
  const counted = [coverage({ discovered: 1240, processed: 300 })];
  // Created: active, or still being set up.
  for (const created of [
    spaceFact("done", null),
    spaceFact("working", "space_provisioning"),
  ])
    expect(allSetMemoryProgress([created], counted)?.text).toBe(
      "300 of 1,240 messages read",
    );
  // A Space made and nothing found yet waits for messages.
  expect(allSetMemoryProgress([spaceFact("done", null)], [])?.state).toBe(
    "waiting",
  );
  // Not created: the person skipped it ("Maybe later"), or the list is not known yet.
  expect(
    allSetMemoryProgress([spaceFact("needs_user", "create_space")], counted),
  ).toBeNull();
  expect(allSetMemoryProgress([], counted)).toBeNull();
});

test("the coverage is read through the key a sync status hint invalidates, again only for the connection that moved", async () => {
  const whatsapp = connection("whatsapp");
  const instagram = connection("instagram");
  const local = (each: r<typeof whatsapp>): LocalConnection => ({
    version: 1,
    ...each,
  });
  const processed = { whatsapp: 10, instagram: 5 };
  const calls: string[] = [];
  const watched = [whatsapp, instagram].map((each) =>
    harness.watch({
      queryKey: importCoverageKey(local(each)),
      queryFn: () =>
        readImportCoverage(
          {
            readImportCoverage: async (request) => {
              calls.push(request.network);
              return coverage({
                discovered: 100,
                processed:
                  processed[request.network as "whatsapp" | "instagram"],
              });
            },
          },
          local(each),
        ),
    }),
  );
  const now = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return active(
      ...watched.map(
        (each) => each.getCurrentResult().data as ReadImportCoverageResponse,
      ),
    )?.text;
  };
  expect(await now()).toBe("15 of 200 messages read");
  processed.whatsapp = 60;
  processed.instagram = 20;
  await harness
    .client()
    .invalidateQueries({ queryKey: importCoverageKey(whatsapp), exact: true });
  expect(await now()).toBe("65 of 200 messages read");
  expect(calls).toEqual(["whatsapp", "instagram", "whatsapp"]);
});
