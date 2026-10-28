import { expect, test } from "bun:test";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { bubbleView } from "../../../packages/client/messenger/src/features/conversation/bubble-view";
import {
  bubbleCorners,
  timelineRows,
  type MessageRow,
} from "../../../packages/client/messenger/src/features/conversation/bubbles";
import { photoCorners } from "../../../packages/client/messenger/src/ui/domain/conversation/bubbleTypes";
import {
  repliedRow,
  replyContext,
} from "../../../packages/client/messenger/src/features/conversation/replied";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import { suggestionTarget } from "../../../packages/client/messenger/src/features/conversation/targets";
import {
  IOS_RADII,
  ANDROID_RADII,
} from "../../../packages/client/messenger/src/ui/theme/scale";
import { message } from "./read-model.support";

// How the timeline groups messages into runs and gives each bubble its place:
// corners, sender names, avatars and the room between rows (ui.md 3.2, 1.5).

const OWN = "account";
const NOW = Date.parse(message(5).sentAt);

const at = (
  sequence: number,
  sender: string,
  extra: r<Partial<TimelineEvent>> = {},
) => message(sequence, { senderId: sender, ...extra });

function messages(rows: readonly r<ReturnType<typeof timelineRows>[number]>[]) {
  return rows.filter((row): row is MessageRow => row.kind === "message");
}

test("a single bubble has a 6 pt tail corner on its sender's side; the rest are 18", () => {
  const radius = IOS_RADII;
  expect(bubbleCorners("single", false, radius)).toEqual({
    topLeft: 18,
    topRight: 18,
    bottomRight: 18,
    bottomLeft: 6,
  });
  expect(bubbleCorners("single", true, radius)).toEqual({
    topLeft: 18,
    topRight: 18,
    bottomRight: 6,
    bottomLeft: 18,
  });
});

test("stacked bubbles are 6 pt where they touch: first below, middle above and below; the last carries the tail", () => {
  const radius = IOS_RADII;
  // The user's side is the right.
  expect(bubbleCorners("first", true, radius)).toMatchObject({
    topRight: 18,
    bottomRight: 6,
  });
  expect(bubbleCorners("middle", true, radius)).toMatchObject({
    topRight: 6,
    bottomRight: 6,
  });
  // The last of a run carries the tail on its sender's side, as a single bubble does (AD0-47).
  expect(bubbleCorners("last", true, radius)).toMatchObject({
    topRight: 6,
    bottomRight: 6,
  });
  // The other side is mirrored, and the far side stays 18.
  expect(bubbleCorners("middle", false, radius)).toEqual({
    topLeft: 6,
    topRight: 18,
    bottomRight: 18,
    bottomLeft: 6,
  });
  expect(bubbleCorners("first", true, radius).topLeft).toBe(18);
  expect(bubbleCorners("last", false, radius).bottomLeft).toBe(6);
  // Android uses the same corners.
  expect(bubbleCorners("single", true, ANDROID_RADII).bottomRight).toBe(6);
});

test("a photo's corners are concentric with its bubble's: 15 and 3 at the edge, 8 under a name or above a caption", () => {
  const incoming = bubbleCorners("single", false, IOS_RADII);
  // The mock's photo under a name: 8, 8, 15, 3.
  expect(photoCorners(incoming, { above: true, below: false })).toEqual({
    topLeft: 8,
    topRight: 8,
    bottomRight: 15,
    bottomLeft: 3,
  });
  // No header: the top corners are at the edge too.
  expect(photoCorners(incoming, { above: false, below: false })).toEqual({
    topLeft: 15,
    topRight: 15,
    bottomRight: 15,
    bottomLeft: 3,
  });
  // A caption below: the bottom corners are inner corners.
  expect(photoCorners(incoming, { above: false, below: true })).toEqual({
    topLeft: 15,
    topRight: 15,
    bottomRight: 8,
    bottomLeft: 6,
  });
});

test("a run is one sender, one day and close in time; names and avatars follow runs in a group", () => {
  const events = [
    at(1, "ana"),
    at(2, "ana"),
    at(3, "ben"),
    at(4, OWN),
    at(5, OWN),
    // A pause longer than five minutes starts a new run.
    at(30, OWN),
  ];
  const rows = timelineRows(events, OWN, NOW, null);
  expect(rows[0]).toMatchObject({ kind: "day", label: "Today" });
  const [m1, m2, m3, m4, m5, m6] = messages(rows);
  expect([m1, m2, m3, m4, m5, m6].map((row) => row?.position)).toEqual([
    "first",
    "last",
    "single",
    "first",
    "last",
    "single",
  ]);
  // Ana's name is above her first bubble; her avatar waits beside the last.
  expect(m1).toMatchObject({ showName: true, avatar: "kept" });
  expect(m2).toMatchObject({ showName: false, avatar: "shown" });
  expect(m3).toMatchObject({ showName: true, avatar: "shown" });
  // The user's own bubbles carry neither.
  expect(m4).toMatchObject({ mine: true, showName: false, avatar: "none" });
  // 2 pt inside a run, 8 pt between runs.
  expect([m1, m2, m3, m4, m5, m6].map((row) => row?.gap)).toEqual([
    8, 2, 8, 8, 2, 8,
  ]);
});

test("in a direct chat the other person has no name line and no avatar", () => {
  const rows = messages(
    timelineRows([at(1, "ana"), at(2, OWN), at(3, "ana")], OWN, NOW, false),
  );
  expect(rows.map((row) => [row.showName, row.avatar])).toEqual([
    [false, "none"],
    [false, "none"],
    [false, "none"],
  ]);
});

test("the read model's kind decides whether a chat shows names and avatars, whoever has spoken", () => {
  const shown = (events: readonly r<TimelineEvent>[], group: boolean | null) =>
    messages(timelineRows(events, OWN, NOW, group)).map((row) => row.showName);
  // A group where only one other person has spoken yet still names them.
  expect(shown([at(1, "ana"), at(2, OWN)], true)).toEqual([true, false]);
  // A direct chat never does, even when the loaded messages came from two people.
  expect(shown([at(1, "ana"), at(2, "ben")], false)).toEqual([false, false]);
  // Until a list row says, the speakers do.
  expect(shown([at(1, "ana"), at(2, OWN)], null)).toEqual([false, false]);
  expect(shown([at(1, "ana"), at(2, "ben")], null)).toEqual([true, true]);
});

test("a day label opens each day, and a new day breaks a run", () => {
  const events = [
    at(1, "ana", { sentAt: "2026-09-29T09:00:00.000Z" }),
    at(2, "ana", { sentAt: "2026-09-29T09:01:00.000Z" }),
    at(3, "ana", { sentAt: "2026-10-01T09:00:00.000Z" }),
  ];
  const now = Date.parse("2026-10-01T09:30:00.000Z");
  const rows = timelineRows(events, OWN, now, null);
  const phone = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
  });
  expect(rows.map((row) => (row.kind === "day" ? row.label : row.key))).toEqual(
    [phone.format(Date.parse(events[0]!.sentAt)), "1", "2", "Today", "3"],
  );
  expect(messages(rows).map((row) => row.position)).toEqual([
    "first",
    "last",
    "single",
  ]);
  expect(timelineRows([], OWN, now, null)).toEqual([]);
});

const context = (events: readonly r<TimelineEvent>[]) => ({
  replies: indexReplies(events),
  senders: new Map(),
  sendersPending: false,
  ownId: OWN,
  radius: IOS_RADII,
});

function viewOf(events: readonly r<TimelineEvent>[], index: number) {
  const row = messages(timelineRows(events, OWN, NOW, null))[index];
  if (row === undefined) throw new Error("No such row");
  return bubbleView(row, context(events));
}

test("a bubble shows a quote of the message it replies to, or says it is out of reach", () => {
  const events = [
    at(1, "ana", { text: "Lunch at 12?" }),
    at(2, OWN, { replyTo: { messageId: "message-1", partId: null } }),
    at(3, "ana", { replyTo: { messageId: "older", partId: null } }),
    at(4, OWN, { replyTo: { messageId: "message-2", partId: null } }),
  ];
  expect(viewOf(events, 0).quote).toBeNull();
  expect(viewOf(events, 1).quote).toEqual({
    kind: "quote",
    sender: "ana",
    text: "Lunch at 12?",
  });
  expect(viewOf(events, 2).quote).toEqual({ kind: "earlier" });
  // The user's own message is quoted as "You".
  expect(viewOf(events, 3).quote).toMatchObject({ sender: "You" });
});

test("a bubble reads as one element: sender, text, time and, for the user's own, that it was sent", () => {
  const events = [
    at(1, "ana"),
    at(2, "ben"),
    at(3, OWN, { text: "On my way" }),
  ];
  // The time is the phone's own clock, so the expected text is made the way the phone makes it.
  const clock = (index: number) =>
    new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(
      Date.parse(events[index]?.sentAt ?? ""),
    );
  expect(viewOf(events, 1).label).toBe(`ben, text 2, ${clock(1)}`);
  expect(viewOf(events, 2).label).toBe(`On my way, ${clock(2)}, Sent`);
  expect(viewOf(events, 2)).toMatchObject({ mine: true, status: "sent" });
  expect(viewOf(events, 1)).toMatchObject({ mine: false, status: null });
  // The send time is kept in milliseconds: it fixes the year of a date in the text that has none.
  expect(viewOf(events, 2).sentAt).toBe(Date.parse(events[2]?.sentAt ?? ""));
});

test("a photo bubble is a photo, with its caption only when it has one; a removed message is its notice", () => {
  const photo = at(1, OWN, { text: "", media: "m", mediaKind: "image" });
  const captioned = at(2, OWN, {
    text: "Lunch",
    media: "m",
    mediaKind: "image",
  });
  const voice = at(3, OWN, { text: "", media: "m", mediaKind: "voice" });
  const removed = at(4, OWN, {
    text: "",
    removed: true,
    media: "m",
    mediaKind: "image",
  });
  const events = [photo, captioned, voice, removed];
  expect(viewOf(events, 0)).toMatchObject({ photo: true, text: null });
  expect(viewOf(events, 1)).toMatchObject({ photo: true, text: "Lunch" });
  // A voice message is named by its attachment view, not drawn as a photo.
  expect(viewOf(events, 2)).toMatchObject({ photo: false, text: null });
  expect(viewOf(events, 3)).toMatchObject({
    photo: false,
    removed: true,
    text: "Message removed",
  });
});

test("the real reply under a message is the first with an explicit reply link, named", () => {
  const target = at(1, "ana", { text: "Can someone pick up Ah Ma?" });
  const events = [
    target,
    at(2, "ben", { text: "Later" }),
    at(3, "ben", {
      text: "I'm near there, I can go",
      replyTo: { messageId: "message-1", partId: null },
    }),
    at(4, OWN, { replyTo: { messageId: "message-1", partId: null } }),
  ];
  const replies = indexReplies(events);
  const senders = new Map([
    [
      "ben",
      {
        userId: "ben",
        name: "Daniel",
        businessName: null,
        pushName: null,
        phone: null,
        avatar: null,
      },
    ],
  ]);
  expect(repliedRow(target, replies, OWN, senders)).toEqual({
    name: "Daniel",
    text: "I'm near there, I can go",
  });
  // A message nobody replied to by link has none: nothing is inferred.
  expect(repliedRow(events[1]!, replies, OWN, senders)).toBeNull();
  // The user's own reply is "You".
  const own = indexReplies([target, events[3]!]);
  expect(repliedRow(target, own, OWN, senders)?.name).toBe("You");
});

test("the composer's reply bar names the sender of the message being answered", () => {
  const events = [at(1, "ana", { text: "Which clinic?" })];
  const chat = {
    network: "whatsapp",
    accountId: "a",
    conversationId: "c",
  } as const;
  expect(replyContext(null, events, OWN, new Map())).toBeNull();
  expect(
    replyContext({ chat, messageId: "message-1" }, events, OWN, new Map()),
  ).toEqual({ name: "ana", text: "Which clinic?" });
  // Older than the loaded pages: the bar still shows, without a name.
  expect(
    replyContext({ chat, messageId: "message-9" }, events, OWN, new Map()),
  ).toEqual({ name: null, text: null });
});

test("a replyable message is a suggestion target: the key the API names it by, and where it is in the chat", () => {
  const events = [at(1, "ana"), at(2, "ben"), at(3, OWN)];
  const listed = (key: string) => ({
    sourceMessageId: "",
    targetKey: key.repeat(64),
    sentAt: "2026-10-01T00:00:00.000Z",
  });
  const replyable = new Map([
    ["message-1", listed("a")],
    ["message-2", listed("b")],
  ]);
  const chat = {
    network: "whatsapp",
    accountId: "a",
    conversationId: "c",
  } as const;
  expect(suggestionTarget(events[0]!, listed("c"))).toEqual({
    targetKey: "c".repeat(64),
    messageId: "message-1",
    sentAt: "2026-10-01T00:00:00.000Z",
    sequence: "1",
  });
});

test("a sender whose profile is still being read is a name placeholder, never the short source id; a profile that has been read names them", () => {
  const events = [at(1, "lid-1234567890123456789")];
  const [row] = messages(timelineRows(events, OWN, NOW, true));
  if (row === undefined) throw new Error("No such row");
  const waiting = bubbleView(row, {
    ...context(events),
    sendersPending: true,
  });
  expect(waiting.name).toEqual({ text: "", note: null, pending: true });
  // A screen reader hears the message, not an empty name or the id.
  expect(waiting.label).not.toContain("lid-");
  expect(waiting.label.startsWith(",")).toBe(false);
  // Read and unknown to the phone: the short id is the true label then.
  const unknown = bubbleView(row, context(events));
  expect(unknown.name?.text).toContain("lid-");
  const known = bubbleView(row, {
    ...context(events),
    sendersPending: true,
    senders: new Map([
      [
        "lid-1234567890123456789",
        {
          userId: "lid-1234567890123456789",
          name: "Ana",
          businessName: null,
          pushName: null,
          phone: null,
          avatar: null,
        },
      ],
    ]),
  });
  expect(known.name).toEqual({ text: "Ana", note: null });
});
