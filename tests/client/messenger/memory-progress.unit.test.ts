import { afterEach, expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import type { SetupFact } from "@common/contracts/native/setup";
import {
  importCoverageKey,
  readImportCoverage,
} from "../../../packages/client/messenger/src/features/sync/coverage";
import type { Selection } from "../../../packages/client/messenger/src/features/groups/selection";
import {
  allSetMemoryProgress,
  spaceMemoryProgress,
  spaceReading,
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

// A Space's own share (FT-10): the coverage of the chats its selection names.

const chatKey = (index: number) => index.toString(16).padStart(64, "0");

const selection = (
  mode: Selection["mode"],
  keys: readonly string[] = [],
  complete = true,
): Selection => ({
  mode,
  accessEpoch: 3,
  keys: new Set(keys),
  complete,
});

/** One connection's chats: chat 1 has 100 found and 40 read, chat 2 has 50 and 50, chat 3 has 200 and 10. */
const whatsappChats = new Map([
  [chatKey(1), coverage({ discovered: 100, processed: 40 })],
  [chatKey(2), coverage({ discovered: 50, processed: 50 })],
  [chatKey(3), coverage({ discovered: 200, processed: 10, failed: 5 })],
]);
const whatsappTotal = coverage({ discovered: 350, processed: 100, failed: 5 });

const shown = (
  chosen: r<Selection> | null,
  chats: readonly (
    ReadonlyMap<string, r<ReadImportCoverageResponse>> | undefined
  )[],
  totals: readonly (r<ReadImportCoverageResponse> | undefined)[] = [
    whatsappTotal,
  ],
) => spaceMemoryProgress("active", spaceReading(chosen, totals, chats));

test("Select All reads every chat, which is the connections' totals, without any per-chat answer", () => {
  expect(shown(selection("all"), [undefined])).toMatchObject({
    state: "reading",
    read: 100,
    found: 350,
    unread: 5,
    text: "100 of 350 messages read",
  });
  // The chats found later are in it too: the totals, not a list of keys.
  expect(shown(selection("all", [chatKey(1)]), [whatsappChats])?.found).toBe(
    350,
  );
  // A connection that has not answered counts for nothing.
  expect(
    shown(
      selection("all"),
      [undefined, undefined],
      [whatsappTotal, undefined, coverage({ discovered: 10, processed: 10 })],
    ),
  ).toMatchObject({ found: 360, read: 110 });
});

test("a Space with chosen chats shows only those chats' share", () => {
  const progress = shown(selection("explicit", [chatKey(1), chatKey(2)]), [
    whatsappChats,
  ]);
  expect(progress).toMatchObject({
    state: "reading",
    read: 90,
    found: 150,
    unread: 0,
    text: "90 of 150 messages read",
  });
  expect(progress?.fraction).toBeCloseTo(0.6, 5);
  // Its chats all read: done, whatever the phone's other chats are doing.
  expect(
    shown(selection("explicit", [chatKey(2)]), [whatsappChats]),
  ).toMatchObject({
    state: "done",
    text: "50 of 50 messages read",
  });
  // A chat with failures names them; the others' share is not touched.
  expect(
    shown(selection("explicit", [chatKey(3)]), [whatsappChats]),
  ).toMatchObject({
    read: 10,
    found: 200,
    unread: 5,
    note: "5 messages could not be read",
  });
});

test("two Spaces on one phone each show their own share of the same reading", () => {
  const chats = [whatsappChats];
  const first = shown(selection("explicit", [chatKey(1), chatKey(2)]), chats);
  const second = shown(selection("explicit", [chatKey(2), chatKey(3)]), chats);
  const everything = shown(selection("all"), chats);
  expect(first?.text).toBe("90 of 150 messages read");
  expect(second?.text).toBe("60 of 250 messages read");
  expect(everything?.text).toBe("100 of 350 messages read");
});

test("chats are found in whichever connection holds them, and a connection without an answer adds nothing", () => {
  const instagramChats = new Map([
    [chatKey(9), coverage({ discovered: 20, processed: 20 })],
  ]);
  const chosen = selection("explicit", [chatKey(1), chatKey(9)]);
  expect(shown(chosen, [whatsappChats, instagramChats])?.text).toBe(
    "60 of 120 messages read",
  );
  expect(shown(chosen, [whatsappChats, undefined])?.text).toBe(
    "40 of 100 messages read",
  );
});

test("a chosen chat with nothing found yet, or no chats chosen, is waiting", () => {
  for (const chosen of [
    selection("explicit", [chatKey(7)]),
    selection("explicit"),
  ])
    expect(shown(chosen, [whatsappChats])).toMatchObject({
      state: "waiting",
      found: 0,
      text: "Looking for messages to read",
    });
});

test("nothing counts until the selection is known whole", () => {
  for (const unknown of [null, selection("explicit", [chatKey(1)], false)])
    expect(shown(unknown, [whatsappChats])).toMatchObject({
      state: "waiting",
      found: 0,
    });
  expect(
    spaceMemoryProgress(
      "paused",
      spaceReading(selection("explicit", [chatKey(1)]), [], [whatsappChats]),
    ),
  ).toBeNull();
});

test("a Space of small chats, each one live window with no history run, shows progress as its chats are read", () => {
  // Five chats of 40 messages: the phone plans each as one live window, so coverage counts them chat by chat.
  const small = (processed: number) =>
    new Map(
      [1, 2, 3, 4, 5].map((index) => [
        chatKey(index),
        coverage({
          discovered: 40,
          fetched: 40,
          processed: index <= processed ? 40 : 0,
        }),
      ]),
    );
  const all = selection("explicit", [1, 2, 3, 4, 5].map(chatKey));
  const at = (processed: number) =>
    shown(
      all,
      [small(processed)],
      [coverage({ discovered: 200, fetched: 200, processed: processed * 40 })],
    );
  // Found, none read: reading from nought, not "Looking for messages".
  expect(at(0)).toMatchObject({
    state: "reading",
    read: 0,
    found: 200,
    text: "0 of 200 messages read",
  });
  expect(at(3)).toMatchObject({
    state: "reading",
    read: 120,
    found: 200,
    text: "120 of 200 messages read",
  });
  expect(at(5)).toMatchObject({ state: "done", fraction: 1 });
  // Select All says the same from the total, and two chats of them alone say their own share.
  expect(
    shown(
      selection("all"),
      [undefined],
      [coverage({ discovered: 200, processed: 120 })],
    )?.text,
  ).toBe("120 of 200 messages read");
  expect(
    shown(selection("explicit", [chatKey(1), chatKey(5)]), [small(3)])?.text,
  ).toBe("40 of 80 messages read");
});
