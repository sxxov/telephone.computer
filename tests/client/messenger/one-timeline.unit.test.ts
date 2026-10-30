import { afterEach, expect, test } from "bun:test";
import type {
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import type { SendRecord } from "@common/contracts/native/send";
import { pendingEntry } from "../../../packages/client/messenger/src/features/composer/live-send";
import { messageText } from "../../../packages/client/messenger/src/features/chats/format";
import { timelineRows } from "../../../packages/client/messenger/src/features/conversation/bubbles";
import {
  oneTimeline,
  rekeyed,
  type OneTimeline,
  type OneTimelineInput,
  type SeenSends,
} from "../../../packages/client/messenger/src/features/conversation/one-timeline";
import { timelineEvents } from "../../../packages/client/messenger/src/features/conversation/timeline";
import { timelineQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { idle, queryHarness, readAll, until } from "./query.support";
import {
  FakeDevice,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";

// What the user sees of a conversation (C150): one list in time order, a send at its tap's time among the messages that
// changes in place when the source echoes it, and every message of the history with all of its words.

const ME = "me";
const NOW = "2026-10-01T08:00:00.000Z";

const harness = queryHarness();
afterEach(() => harness.reset());

/** The time `seconds` from NOW. */
const at = (seconds: number): string =>
  new Date(Date.parse(NOW) + seconds * 1000).toISOString();

/** A message of the phone's read model, from before NOW unless told otherwise: the user's own when `mine`. */
function event(
  sequence: number,
  words: string,
  mine = false,
  extra: r<Partial<TimelineEvent>> = {},
): TimelineEvent {
  return message(sequence, {
    text: words,
    senderId: mine ? ME : "peer",
    fromMe: mine,
    status: mine ? ("sent" as const) : null,
    sentAt: at(sequence - 10_000),
    ...extra,
  });
}

/** A saved send of the runtime's list: on its way and unechoed unless told otherwise. */
function record(
  id: string,
  words: string | null,
  extra: r<Partial<SendRecord>> = {},
): SendRecord {
  return {
    commandId: id,
    sequence: id.replace(/\D/gu, "") || "1",
    submittedAt: NOW,
    dispatchStarted: true,
    status: "queued",
    text: words,
    replyTo: null,
    echo: null,
    removed: false,
    ...extra,
  };
}

const live = (
  id: string,
  words: string,
  status: SendRecord["status"] = "queued",
) => ({
  entry: { commandId: id, status, submittedAt: NOW, text: words },
  refused: false,
});

type Screen = { timeline: OneTimeline; rows: readonly SeenRow[] };
type SeenRow = {
  key: string;
  words: string;
  mine: boolean;
  mark: string | null;
};

/** The conversation as the chat draws it: the list's rows with how each send stands. */
function show(
  input: r<Partial<OneTimelineInput>>,
  seen: SeenSends = new Map(),
): Screen {
  const timeline = oneTimeline({
    events: [],
    hasOlder: false,
    records: [],
    live: null,
    refusalShown: false,
    seen,
    retryable: false,
    ...input,
  });
  const rows = rekeyed(
    timelineRows(timeline.events, Date.parse(NOW), false),
    timeline.keys,
  );
  return {
    timeline,
    rows: rows.flatMap((row) =>
      row.kind === "message"
        ? [
            {
              key: row.key,
              words: row.event.text,
              mine: row.mine,
              mark: timeline.pending.get(row.key)?.mark ?? null,
            },
          ]
        : [],
    ),
  };
}

test("a send is the user's bubble at the bottom from the tap, after every message and before the source has heard of it", () => {
  const screen = show({
    events: [event(1, "Lunch?"), event(2, "Sure", true)],
    live: live("c1", "Table for four at 12:30"),
  });
  expect(screen.rows.map((row) => row.words)).toEqual([
    "Lunch?",
    "Sure",
    "Table for four at 12:30",
  ]);
  expect(screen.rows.at(-1)).toMatchObject({
    key: "send:c1",
    mine: true,
    mark: "sending",
  });
});

test("when the source echoes it the same row becomes the confirmed message in place: one row, one key, the same position", () => {
  const events = [event(1, "Lunch?"), event(2, "Sure", true)];
  const sending = show({ events, live: live("c1", "Table for four") });
  // The runtime's list has it, saved, still without an echo.
  const saved = show(
    {
      events,
      records: [record("c1", "Table for four", { status: "source_confirmed" })],
    },
    sending.timeline.seen,
  );
  expect(saved.rows).toEqual([
    ...sending.rows.slice(0, -1),
    { key: "send:c1", words: "Table for four", mine: true, mark: "sent" },
  ]);
  // The source's own copy arrives and the saved send names it (its words are gone from the record).
  const echoed = show(
    {
      events: [...events, event(3, "Table for four", true)],
      records: [
        record("c1", null, {
          status: "source_confirmed",
          echo: { messageId: "message-3", partId: "" },
        }),
      ],
    },
    saved.timeline.seen,
  );
  expect(echoed.rows).toHaveLength(sending.rows.length);
  expect(echoed.rows.map((row) => row.key)).toEqual(
    sending.rows.map((row) => row.key),
  );
  // Now it is the source's message: nothing says it is a send any more.
  expect(echoed.rows.at(-1)).toEqual({
    key: "send:c1",
    words: "Table for four",
    mine: true,
    mark: null,
  });
  expect(echoed.timeline.pending.size).toBe(0);
});

test("the saved send is read before the message is: the bubble stays as it was, with no gap and no second row", () => {
  const events = [event(1, "Lunch?")];
  const sending = show({ events, live: live("c1", "On my way") });
  const early = show(
    {
      events,
      records: [
        record("c1", null, {
          status: "source_confirmed",
          echo: { messageId: "message-2", partId: "" },
        }),
      ],
    },
    sending.timeline.seen,
  );
  expect(early.rows.map((row) => row.words)).toEqual(["Lunch?", "On my way"]);
  expect(early.rows.at(-1)).toMatchObject({ key: "send:c1", mark: "sent" });
});

test("the message is read before the saved send names it: it is not drawn twice", () => {
  const events = [event(1, "Lunch?")];
  const sending = show({ events, live: live("c1", "On my way") });
  const early = show(
    {
      events: [...events, event(2, "On my way", true)],
      records: [record("c1", "On my way", { status: "source_confirmed" })],
    },
    sending.timeline.seen,
  );
  expect(early.rows.map((row) => row.words)).toEqual(["Lunch?", "On my way"]);
  expect(early.rows.at(-1)).toMatchObject({ key: "send:c1", mark: null });
});

test("a message that arrives while the send waits goes by its time: above it when sent before the tap, below it after", () => {
  const events = [event(1, "Lunch?")];
  const sending = show({ events, live: live("c1", "On my way") });
  const heard = show(
    {
      events: [...events, event(2, "Where are you?")],
      live: live("c1", "On my way"),
    },
    sending.timeline.seen,
  );
  expect(heard.rows.map((row) => row.words)).toEqual([
    "Lunch?",
    "Where are you?",
    "On my way",
  ]);
  const later = show(
    {
      events: [
        ...events,
        event(2, "Where are you?"),
        event(3, "Never mind, I see you", false, { sentAt: at(5) }),
      ],
      live: live("c1", "On my way"),
    },
    heard.timeline.seen,
  );
  expect(later.rows.map((row) => [row.words, row.mark])).toEqual([
    ["Lunch?", null],
    ["Where are you?", null],
    ["On my way", "sending"],
    ["Never mind, I see you", null],
  ]);
  const echoed = show(
    {
      events: [
        ...events,
        event(2, "Where are you?"),
        event(3, "On my way", true),
      ],
      records: [
        record("c1", null, {
          status: "source_confirmed",
          echo: { messageId: "message-3", partId: "" },
        }),
      ],
    },
    heard.timeline.seen,
  );
  expect(echoed.rows.map((row) => row.words)).toEqual(
    heard.rows.map((row) => row.words),
  );
  expect(echoed.rows.at(-1)?.key).toBe("send:c1");
});

test("two sends with the same words are matched with their echoes in the order they were sent", () => {
  const first = show({ live: live("c1", "ok") });
  const second = show(
    {
      records: [
        record("c1", "ok"),
        record("c2", "ok", { submittedAt: "2026-10-01T08:00:01.000Z" }),
      ].reverse(),
    },
    first.timeline.seen,
  );
  expect(second.rows.map((row) => row.key)).toEqual(["send:c1", "send:c2"]);
  const echoed = show(
    {
      events: [event(1, "ok", true)],
      records: [
        record("c2", "ok", { submittedAt: "2026-10-01T08:00:01.000Z" }),
        record("c1", "ok"),
      ],
    },
    second.timeline.seen,
  );
  // The first echo is the first send's; the second send is still waiting, after it.
  expect(echoed.rows.map((row) => [row.key, row.mark])).toEqual([
    ["send:c1", null],
    ["send:c2", "sending"],
  ]);
});

test("a reply send quotes the message it answers from the tap, and only when that message is loaded", () => {
  const events = [event(1, "Lunch at one?"), event(2, "Table for four")];
  const reply = pendingEntry(
    "c1",
    {
      text: "Yes",
      replyTo: {
        chat: { network: "whatsapp", accountId: "a", conversationId: "x" },
        messageId: "message-1",
        partId: "part-0",
      },
    },
    NOW,
  );
  const screen = show({ events, live: { entry: reply, refused: false } });
  expect(screen.timeline.pending.get("send:c1")?.quote?.text).toBe(
    "Lunch at one?",
  );
  // The event the row stands for carries the link, so its echo-less bubble reads as a reply.
  expect(screen.timeline.events.at(-1)?.replyTo).toEqual({
    messageId: "message-1",
    partId: "part-0",
  });
  const older = show({
    events: [event(2, "Table for four")],
    live: { entry: reply, refused: false },
  });
  expect(older.timeline.pending.get("send:c1")?.quote).toBeNull();
  // A send that is no reply has no quote.
  expect(
    show({ events, live: live("c2", "ok") }).timeline.pending.get("send:c2")
      ?.quote,
  ).toBeNull();
});

test("a send that failed stays where it was sent, says it was not sent, and only the newest offers Retry", () => {
  const screen = show({
    events: [event(1, "Lunch?")],
    records: [
      record("c2", "second", {
        status: "retryable_failure",
        submittedAt: "2026-10-01T08:00:01.000Z",
      }),
      record("c1", "first", { status: "retryable_failure" }),
    ],
    retryable: true,
  });
  expect(screen.rows.map((row) => [row.words, row.mark])).toEqual([
    ["Lunch?", null],
    ["first", "not_sent"],
    ["second", "not_sent"],
  ]);
  const retries = [...screen.timeline.pending.values()].map(
    (send) => send.retry,
  );
  expect(retries).toEqual([false, true]);
});

test("a send the runtime refused stays while the composer tells the refusal, and goes when the person types again", () => {
  const refused = { ...live("c1", "no", "permanent_failure"), refused: true };
  const shown = show({ live: refused, refusalShown: true });
  expect(shown.rows).toEqual([
    { key: "send:c1", words: "no", mine: true, mark: "failed" },
  ]);
  expect(show({ live: refused, refusalShown: false }).rows).toEqual([]);
});

test("a chat opened after a send was echoed shows the message alone, and a removed echo shows nothing", () => {
  const events = [event(1, "Lunch?"), event(2, "On my way", true)];
  const opened = show({
    events,
    records: [
      record("c1", null, {
        status: "source_confirmed",
        echo: { messageId: "message-2", partId: "" },
      }),
    ],
  });
  expect(opened.rows.map((row) => row.words)).toEqual(["Lunch?", "On my way"]);
  expect(opened.timeline.pending.size).toBe(0);
  const removed = show({
    events: [event(1, "Lunch?")],
    records: [
      record("c9", null, { removed: true, status: "source_confirmed" }),
    ],
  });
  expect(removed.rows.map((row) => row.words)).toEqual(["Lunch?"]);
});

test("a send with a photo and no words is a bubble that names the photo, never 'Message without text'", () => {
  const screen = show({
    records: [
      record("c1", "", { attachment: { kind: "image", name: "lunch.jpg" } }),
    ],
  });
  expect(screen.timeline.pending.get("send:c1")).toMatchObject({
    attachment: "Photo: lunch.jpg",
  });
  expect(screen.rows.at(-1)?.words).toBe("");
});

test("sends the source never echoed sit among the messages by the time of their taps, not after all of them", () => {
  // WhatsApp never tells the phone that sent a message of it, so a send from before the runtime saved its own sends
  // stays a saved send; the person's replies are after it, and messages from before it are above it.
  const screen = show({
    events: [
      event(1, "Are you coming tonight?", false, { sentAt: at(-120) }),
      event(2, "Great, see you at 8", false, { sentAt: at(30) }),
      event(3, "Sent from my phone", true, { sentAt: at(45) }),
      event(4, "Bring the cake", false, { sentAt: at(90) }),
    ],
    records: [
      record("c2", "I'll bring it", {
        status: "source_confirmed",
        submittedAt: at(120),
      }),
      record("c1", "Yes, I'll be there", {
        status: "source_confirmed",
        submittedAt: at(0),
      }),
    ],
  });
  expect(screen.rows.map((row) => [row.words, row.mine])).toEqual([
    ["Are you coming tonight?", false],
    ["Yes, I'll be there", true],
    ["Great, see you at 8", false],
    ["Sent from my phone", true],
    ["Bring the cake", false],
    ["I'll bring it", true],
  ]);
  // The rows a range on screen names stand for the confirmed message next to them.
  const [first, last] = [...screen.timeline.rowSequences];
  expect(screen.timeline.standIns.get(first!)).toBe("1");
  expect(screen.timeline.standIns.get(last!)).toBe("4");
});

test("a send from before the oldest loaded message waits for its page, and shows at its place once that page is read", () => {
  const records = [
    record("c1", "Happy birthday!", {
      status: "source_confirmed",
      submittedAt: at(-50_000),
    }),
  ];
  const events = [event(10, "Thanks!"), event(11, "Dinner?", false)];
  const paged = show({ events, records, hasOlder: true });
  expect(paged.rows.map((row) => row.words)).toEqual(["Thanks!", "Dinner?"]);
  expect(paged.timeline.pending.size).toBe(0);
  const older = event(1, "It's my birthday", false, { sentAt: at(-60_000) });
  const all = show({ events: [older, ...events], records, hasOlder: false });
  expect(all.rows.map((row) => row.words)).toEqual([
    "It's my birthday",
    "Happy birthday!",
    "Thanks!",
    "Dinner?",
  ]);
});

test("the list has no length cap: a long history and any number of waiting sends are all rows, with every message's whole text", () => {
  const long = "a long message ".repeat(4_000);
  const events = Array.from({ length: 1_200 }, (_unused: unknown, index) =>
    event(
      index + 1,
      index === 600 ? long : `message ${String(index + 1)}`,
      index % 3 === 0,
    ),
  );
  const screen = show({
    events,
    records: Array.from({ length: 40 }, (_unused: unknown, index) =>
      record(`s${String(40 - index)}`, `waiting ${String(40 - index)}`, {
        submittedAt: new Date(
          Date.parse(NOW) + (40 - index) * 1000,
        ).toISOString(),
      }),
    ),
  });
  expect(screen.rows).toHaveLength(1_240);
  expect(screen.rows[600]?.words).toBe(long);
  expect(messageText(events[600]!)).toHaveLength(long.length);
  expect(screen.rows.at(-1)?.words).toBe("waiting 40");
});

test("the history pages back to its first message with no page cap, however long the chat", async () => {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", connection("whatsapp"));
  const key = chatKeyOf(7);
  const total = 2_500;
  fake.timelines.set(
    key,
    Array.from({ length: total }, (_unused: unknown, index: number) =>
      message(total - index),
    ),
  );
  const options = timelineQuery(
    createReadModel(fake.native),
    connection("whatsapp"),
    key,
  );
  expect("maxPages" in options).toBe(false);
  const timeline = harness.mount(options);
  await until(timeline, idle);
  await readAll(timeline);
  const events = timelineEvents(
    (timeline.getCurrentResult().data?.pages ?? []) as ReadTimelineResponse[],
  );
  expect(events).toHaveLength(total);
  expect(events[0]?.sequence).toBe("1");
  expect(events.at(-1)?.sequence).toBe(String(total));
  expect(timeline.getCurrentResult().hasNextPage).toBe(false);
});
