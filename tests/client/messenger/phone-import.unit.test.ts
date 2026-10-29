import { afterEach, expect, test } from "bun:test";
import type { SetupFact } from "@common/contracts/native/setup";
import type { SourceNetwork } from "@common/contracts/source";
import { phoneImports } from "../../../packages/client/messenger/src/features/sync/phone-import";
import {
  invalidateSetupStatus,
  setupStatusOf,
  setupStatusQuery,
} from "../../../packages/client/messenger/src/features/sync/setup-status";
import { queryHarness } from "./query.support";
import { connection } from "./read-model.support";

// The import of each linked chat app onto the phone (FTUE08, C131), from the
// `history_received` fact of its connection: the counts, the phase, the stuck
// state with its reason and fix, and the screen's copy.

const harness = queryHarness();
afterEach(() => harness.reset());

function fact(
  id: SetupFact["fact"],
  state: SetupFact["state"],
  more: Partial<SetupFact> = {},
): SetupFact {
  return {
    fact: id,
    state,
    code: state === "done" ? null : "waiting",
    since: "2026-10-17T08:00:00Z",
    budgetMs: 0,
    stuck: false,
    counts: [],
    ...more,
  };
}

const counts = (
  conversations: number,
  chats: number,
  messages: number,
  more: { progress?: number; unavailable?: number } = {},
) => [
  { name: "conversations", value: conversations },
  { name: "progress", value: more.progress ?? 0 },
  { name: "unavailable", value: more.unavailable ?? 0 },
  { name: "chats", value: chats },
  { name: "messages", value: messages },
];

const linked = fact("chat_app_linked", "done");

/** One connection's checklist: linked, with this `history_received`. */
const app = (history: r<SetupFact> | undefined): readonly r<SetupFact>[] =>
  history === undefined ? [linked] : [linked, history];

/** The imports of apps, from each one's checklist: what `usePhoneImports` returns. */
function imports(...lists: readonly (readonly r<SetupFact>[])[]) {
  const networks: SourceNetwork[] = [
    "whatsapp",
    "instagram",
    "facebook_messenger",
  ];
  return phoneImports(
    setupStatusOf(
      lists.map((_, index) => connection(networks[index] ?? "whatsapp")),
      lists.map((facts) => ({ data: { facts: [...facts] }, isPending: false })),
    ),
  );
}

const whatsapp = (history: r<SetupFact> | undefined) => imports(app(history));
const firstApp = (history: r<SetupFact> | undefined) => {
  const [first] = whatsapp(history).apps;
  if (first === undefined) throw new Error("no app");
  return first;
};

test("waiting for the phone: nothing received, no figure to show yet", () => {
  const waiting = firstApp(
    fact("history_received", "working", { code: "waiting_for_phone" }),
  );
  expect(waiting).toMatchObject({
    network: "whatsapp",
    name: "WhatsApp",
    phase: "waiting_for_phone",
    done: false,
    conversations: 0,
    chats: 0,
    messages: 0,
    fraction: null,
    phaseLabel: "Waiting for your phone",
    counts: [],
    stuck: null,
    label: "WhatsApp import: Waiting for your phone",
  });
});

test("receiving: the messages loaded, and the chats ready of the conversations received (n/n chats)", () => {
  const receiving = firstApp(
    fact("history_received", "working", {
      code: "receiving",
      counts: counts(312, 120, 4300),
    }),
  );
  expect(receiving).toMatchObject({
    phase: "receiving",
    done: false,
    conversations: 312,
    chats: 120,
    messages: 4300,
    phaseLabel: "Receiving chats",
    counts: ["4,300 messages", "120/312 chats"],
    stuck: null,
  });
  expect(receiving.fraction).toBeCloseTo(120 / 312, 5);
});

test("creating chats follows the same counts; chats ready never pass the conversations received", () => {
  const creating = firstApp(
    fact("history_received", "working", {
      code: "creating_chats",
      counts: counts(312, 300, 52_000),
    }),
  );
  expect(creating).toMatchObject({
    phase: "creating_chats",
    phaseLabel: "Creating chats",
    messages: 52_000,
  });
  expect(creating.counts).toEqual(["52,000 messages", "300/312 chats"]);
  expect(creating.fraction).toBeCloseTo(300 / 312, 5);
  const ahead = firstApp(
    fact("history_received", "working", {
      code: "creating_chats",
      counts: counts(10, 12, 1),
    }),
  );
  expect(ahead.fraction).toBe(1);
  // More chats ready than counted as sent: no total to show them against.
  expect(ahead.counts).toEqual(["1 message", "12 chats"]);
});

test("done: the import is complete whatever the counts say", () => {
  const done = firstApp(
    fact("history_received", "done", { counts: counts(312, 312, 52_000) }),
  );
  expect(done).toMatchObject({
    phase: "done",
    done: true,
    fraction: 1,
    phaseLabel: "Imported",
    stuck: null,
    counts: ["52,000 messages", "312/312 chats"],
  });
  // A history with no chats at all is still done, with nothing to count.
  expect(firstApp(fact("history_received", "done")).counts).toEqual([]);
});

test("one of each count reads in the singular", () => {
  expect(
    firstApp(
      fact("history_received", "working", {
        code: "receiving",
        counts: counts(1, 1, 1),
      }),
    ).counts,
  ).toEqual(["1 message", "1/1 chat"]);
});

test("a source that counts no conversations shows its chats without a total", () => {
  expect(
    firstApp(
      fact("history_received", "working", {
        code: "receiving",
        counts: [
          { name: "chats", value: 40 },
          { name: "messages", value: 900 },
        ],
      }),
    ).counts,
  ).toEqual(["900 messages", "40 chats"]);
});

test("a linked app the service has not reported on yet is waiting, not missing", () => {
  expect(firstApp(undefined)).toMatchObject({
    phase: "waiting_for_phone",
    done: false,
    fraction: null,
    stuck: null,
  });
});

test("an app that is not linked is not listed, and nothing is listed before the checklists are read", () => {
  const unlinked = fact("chat_app_linked", "needs_user", {
    code: "link_a_chat_app",
  });
  const only = imports(
    [unlinked, fact("history_received", "working", { code: "receiving" })],
    app(fact("history_received", "working", { code: "receiving" })),
  );
  expect(only.apps.map((each) => each.network)).toEqual(["instagram"]);
  const unread = phoneImports(
    setupStatusOf(
      [connection("whatsapp")],
      [{ data: undefined, isPending: true }],
    ),
  );
  expect(unread).toMatchObject({ ready: false, apps: [], done: false });
  expect(imports()).toMatchObject({ ready: false, apps: [], done: false });
});

test("past its budget a working import says why and what to do, by phase", () => {
  const stuck = (code: string) =>
    firstApp(fact("history_received", "working", { code, stuck: true })).stuck;
  expect(stuck("waiting_for_phone")).toEqual({
    code: "waiting_for_phone",
    reason: "Your phone has not sent your chats yet",
    fix: "Keep WhatsApp open on your phone and connected",
  });
  expect(stuck("receiving")).toEqual({
    code: "receiving",
    reason: "Your chats have stopped arriving",
    fix: "Keep WhatsApp open on your phone and connected",
  });
  expect(stuck("creating_chats")).toEqual({
    code: "creating_chats",
    reason: "Your chats are taking too long to set up",
    fix: "Keep WhatsApp open on your phone and connected",
  });
});

test("a failing import is stuck only past its budget; one the person must fix shows at once", () => {
  const failing = (stuck: boolean) =>
    firstApp(
      fact("history_received", "failing", { code: "connector_stopped", stuck }),
    ).stuck;
  expect(failing(false)).toBeNull();
  expect(failing(true)).toEqual({
    code: "connector_stopped",
    reason: "Importing hit a problem",
    fix: "Keep WhatsApp open on your phone and connected",
  });
  expect(
    firstApp(
      fact("history_received", "needs_user", {
        code: "link_again",
        stuck: false,
      }),
    ).stuck,
  ).toEqual({
    code: "link_again",
    reason: "WhatsApp is not connected",
    fix: "Link WhatsApp again",
  });
  // A fact that names no phase has not got going, as far as we can tell.
  expect(
    firstApp(fact("history_received", "failing", { code: "connector_stopped" }))
      .phase,
  ).toBe("waiting_for_phone");
});

test("an app other than WhatsApp is named, and its fix is not about the phone's WhatsApp", () => {
  const [instagram] = imports(
    app(fact("history_received", "working", { code: "waiting_for_phone" })),
    app(
      fact("history_received", "working", {
        code: "waiting_for_phone",
        stuck: true,
      }),
    ),
  ).apps.slice(1);
  expect(instagram).toMatchObject({
    network: "instagram",
    name: "Instagram",
    phaseLabel: "Waiting for Instagram",
    stuck: {
      reason: "Instagram has not sent your chats yet",
      fix: "Keep this app open and your phone online",
    },
  });
});

test("several apps: each has its own progress, the import is done only when every app is, and one stuck app shows", () => {
  const receiving = fact("history_received", "working", {
    code: "receiving",
    counts: counts(40, 10, 100),
  });
  const done = fact("history_received", "done", { counts: counts(5, 5, 20) });
  const mixed = imports(app(done), app(receiving), app(undefined));
  expect(mixed.apps.map((each) => [each.network, each.phase])).toEqual([
    ["whatsapp", "done"],
    ["instagram", "receiving"],
    ["facebook_messenger", "waiting_for_phone"],
  ]);
  expect(mixed).toMatchObject({
    ready: true,
    done: false,
    stuck: false,
    title: "Importing Chats",
    primaryLabel: "Continue",
  });
  const stuckSecond = imports(
    app(done),
    app(
      fact("history_received", "working", { code: "receiving", stuck: true }),
    ),
  );
  expect(stuckSecond).toMatchObject({ done: false, stuck: true });
  expect(stuckSecond.apps.map((each) => each.stuck === null)).toEqual([
    true,
    false,
  ]);
  const finished = imports(app(done), app(done));
  expect(finished).toMatchObject({
    done: true,
    stuck: false,
    title: "History Imported",
    subtitle:
      "Everything we found is imported. New messages arrive as they come.",
    primaryLabel: "Done",
  });
});

test("the screen's copy is data, and the footnote says where the chats are read", () => {
  expect(whatsapp(undefined)).toMatchObject({
    title: "Importing Chats",
    subtitle:
      "Newest chats first. You can start using the app while this runs.",
    primaryLabel: "Continue",
    footnote:
      "Your chats are read on this phone. Memories appear as they are found.",
  });
  // Nothing to finish before an app is linked, so nothing is done.
  expect(imports()).toMatchObject({ done: false, title: "Importing Chats" });
});

test("the import never waits on a Space or the server: it follows the checklist's hints, read again only when the service says a fact changed", async () => {
  let history = fact("history_received", "working", {
    code: "waiting_for_phone",
  });
  const calls: unknown[] = [];
  const bridge = {
    readSetupStatus: async (request: object) => {
      calls.push(request);
      return { facts: [linked, history] };
    },
  };
  const target = connection("whatsapp");
  const watched = harness.watch(setupStatusQuery(bridge, target));
  const now = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return phoneImports(
      setupStatusOf(
        [target],
        [
          {
            data: watched.getCurrentResult().data as { facts: SetupFact[] },
            isPending: false,
          },
        ],
      ),
    );
  };
  expect((await now()).apps[0]?.phase).toBe("waiting_for_phone");
  history = fact("history_received", "working", {
    code: "receiving",
    counts: counts(50, 5, 200),
  });
  // No hint, no read: the checklist stands.
  expect((await now()).apps[0]?.phase).toBe("waiting_for_phone");
  await invalidateSetupStatus(harness.client(), target);
  expect((await now()).apps[0]).toMatchObject({
    phase: "receiving",
    messages: 200,
  });
  history = fact("history_received", "done", { counts: counts(50, 50, 900) });
  await invalidateSetupStatus(harness.client(), target);
  const finished = await now();
  expect(finished).toMatchObject({ done: true, title: "History Imported" });
  expect(calls).toHaveLength(3);
});

test("the bar follows what the app has sent as well as the chats made, so it moves while chunks arrive", () => {
  const bar = (
    code: string,
    conversations: number,
    chats: number,
    progress: number,
  ) =>
    firstApp(
      fact("history_received", "working", {
        code,
        counts: counts(conversations, chats, 0, { progress }),
      }),
    );
  // Nothing known yet: indeterminate, not 0%.
  expect(bar("waiting_for_phone", 0, 0, 0).fraction).toBeNull();
  // The app reports progress before any chat exists: the bar is already moving.
  expect(bar("receiving", 0, 0, 40).fraction).toBeCloseTo(0.2, 5);
  // Half of what was sent is made into chats while 60% of the history has come.
  expect(bar("receiving", 100, 50, 60).fraction).toBeCloseTo(0.55, 5);
  // Everything sent and made: full; a chat count past the conversations never passes it.
  expect(bar("creating_chats", 100, 100, 100).fraction).toBe(1);
  expect(bar("creating_chats", 10, 12, 100).fraction).toBe(1);
  // Never past the whole, whatever the app reports.
  expect(bar("receiving", 10, 10, 250).fraction).toBe(1);
  expect(bar("receiving", 100, 50, 60)).toMatchObject({ progress: 60 });
});

test("a lost chunk shows its reason and fix once the import is stuck, and the app asked the phone again", () => {
  const lost = firstApp(
    fact("history_received", "working", {
      code: "history_chunk_unavailable",
      stuck: true,
      counts: counts(0, 0, 0, { unavailable: 1 }),
    }),
  );
  expect(lost).toMatchObject({ phase: "waiting_for_phone", unavailable: 1 });
  expect(lost.stuck).toEqual({
    code: "history_chunk_unavailable",
    reason: "WhatsApp could not send part of your history",
    fix: "Open WhatsApp on your phone and keep it open; we asked it to send that part again",
  });
  // Before the budget it is only working.
  expect(
    firstApp(
      fact("history_received", "working", {
        code: "history_chunk_unavailable",
        counts: counts(0, 0, 0, { unavailable: 1 }),
      }),
    ).stuck,
  ).toBeNull();
});
