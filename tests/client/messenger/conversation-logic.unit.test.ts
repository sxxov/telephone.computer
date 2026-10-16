import { expect, test } from "bun:test";
import type { SendRecord } from "@common/contracts/native/send";
import {
  sparkleOnDark,
  sparkleRoom,
} from "../../../packages/client/messenger/src/features/conversation/bubble-view";
import type { BubbleView } from "../../../packages/client/messenger/src/features/conversation/bubble-view";
import {
  memoryEntries,
  memoryWindowIds,
  memoryQuery,
  ownedTexts,
} from "../../../packages/client/messenger/src/features/conversation/memory-marks";
import {
  chatMemoriesRoute,
  chatSearchRoute,
  chatSettingsRoute,
  sourcesRoute,
} from "../../../packages/client/messenger/src/features/conversation/routes";
import { sendRows } from "../../../packages/client/messenger/src/features/conversation/sends";
import { attachButtonRect } from "../../../packages/client/messenger/src/features/composer/attach-anchor";
import { findCachedMemory } from "../../../packages/client/messenger/src/features/memories/sources-api";
import { chatMemoriesQuery } from "../../../packages/client/messenger/src/features/memories/search-queries";
import { composerNotices } from "../../../packages/client/messenger/src/features/composer/notices";
import { placePopover } from "../../../packages/client/messenger/src/ui/components/popoverPlacement";
import { IOS_RADII } from "../../../packages/client/messenger/src/ui/theme/scale";
import { message } from "./read-model.support";

// What the conversation decides before it draws: which memories to read, what
// each send's mark is, what the composer says, and where a popover goes.

test("memories are read for whole blocks around what is on screen, so scrolling inside a block repeats the request", () => {
  const events = Array.from({ length: 100 }, (_, index) => message(index + 1));
  const ids = (newest: string, oldest: string) =>
    memoryWindowIds(events, { newest, oldest }, 40);
  // Sequences 45 to 50 sit in the block 40 to 79.
  const block = ids("50", "45");
  expect(block).toHaveLength(40);
  expect(block[0]).toBe("message-40");
  expect(block.at(-1)).toBe("message-79");
  // Scrolling inside the block asks for exactly the same messages.
  expect(ids("60", "41")).toEqual(block);
  // Crossing into the next block widens the window by that block (the chat has 100 messages).
  const wider = ids("85", "70");
  expect(wider).toHaveLength(61);
  expect(wider[0]).toBe("message-40");
  expect(wider.at(-1)).toBe("message-100");
  expect(memoryWindowIds(events, null, 40)).toEqual([]);
  // A message with several parts is one id.
  const parts = [
    message(1),
    message(2, { messageId: "message-1", partId: "p2" }),
  ];
  expect(memoryWindowIds(parts, { newest: "2", oldest: "1" }, 40)).toEqual([
    "message-1",
  ]);
});

test("a popover shows the first two memories, the caller's own with their text and the others' without", () => {
  const owned = new Map([["a", "Lunch at 12"]]);
  expect(memoryEntries(["a", "b", "c"], owned)).toEqual([
    { id: "a", text: "Lunch at 12", owner: "yours" },
    { id: "b", text: null, owner: "shared" },
  ]);
  expect(memoryEntries([], owned)).toEqual([]);
});

function view(overrides: r<Partial<BubbleView>>): BubbleView {
  return {
    mine: false,
    corners: { topLeft: 18, topRight: 18, bottomRight: 18, bottomLeft: 6 },
    name: null,
    quote: null,
    text: "hi",
    removed: false,
    time: "08:41",
    edited: false,
    status: null,
    photo: false,
    label: "hi",
    ...overrides,
  };
}

test("the sparkle takes room on the name line, else the quote, else the text; a bare photo carries it on the photo", () => {
  const name = { text: "Ana", note: null, seed: "ana" };
  const quote = { kind: "earlier" } as const;
  expect(sparkleRoom(view({ name }), true)).toBe("name");
  expect(sparkleRoom(view({ name, quote }), true)).toBe("name");
  expect(sparkleRoom(view({ quote }), true)).toBe("quote");
  expect(sparkleRoom(view({}), true)).toBe("text");
  expect(sparkleRoom(view({ photo: true, text: null }), true)).toBe("none");
  expect(sparkleRoom(view({ name }), false)).toBe("none");
  // It is light on the user's tint and on a bare photo's dark pill; tinted elsewhere.
  expect(sparkleOnDark(view({ mine: true }))).toBe(true);
  expect(sparkleOnDark(view({ photo: true, text: null }))).toBe(true);
  expect(sparkleOnDark(view({ photo: true, name }))).toBe(false);
  expect(sparkleOnDark(view({}))).toBe(false);
});

const record = (
  index: number,
  status: SendRecord["status"],
  extra: r<Partial<SendRecord>> = {},
): SendRecord => ({
  commandId: `command-${String(index)}`,
  sequence: String(index),
  submittedAt: "2026-10-01T08:00:00.000Z",
  dispatchStarted: status !== "queued",
  status,
  text: `send ${String(index)}`,
  replyTo: null,
  echo: null,
  removed: false,
  ...extra,
});

test("a send's mark follows its saved status, and its bubble shows the clock, the check, or neither", () => {
  const rows = sendRows(
    [
      record(1, "queued"),
      record(2, "source_confirmed"),
      record(3, "outcome_unknown"),
      record(4, "retryable_failure"),
      record(5, "permanent_failure"),
    ],
    IOS_RADII,
    false,
  );
  expect(rows.map((row) => row.mark)).toEqual([
    "sending",
    "sent",
    "unconfirmed",
    "not_sent",
    "failed",
  ]);
  // Failures are told under the bubble, not by an icon in it.
  expect(rows.map((row) => row.bubble.status)).toEqual([
    "sending",
    "sent",
    "sent",
    null,
    null,
  ]);
  expect(rows[3]?.bubble.label).toMatch(/Not sent$/u);
  expect(rows[4]?.bubble.label).toMatch(/Couldn't send$/u);
  expect(rows.every((row) => row.bubble.mine && !row.retry)).toBe(true);
});

test("the sends stack as one run of the user's bubbles, with a retry only on the newest failed one when the draft can be sent again", () => {
  const records = [
    record(1, "retryable_failure"),
    record(2, "source_confirmed"),
    record(3, "retryable_failure"),
  ];
  const rows = sendRows(records, IOS_RADII, true);
  expect(rows.map((row) => row.gap)).toEqual([8, 2, 2]);
  expect(rows.map((row) => row.bubble.corners.bottomRight)).toEqual([6, 6, 18]);
  expect(rows.map((row) => row.bubble.corners.topRight)).toEqual([18, 6, 6]);
  expect(rows.map((row) => row.retry)).toEqual([false, false, true]);
  expect(sendRows(records, IOS_RADII, false).some((row) => row.retry)).toBe(
    false,
  );
  // A send with a photo and no text names what it carries.
  const photo = sendRows(
    [
      record(4, "queued", {
        text: "",
        attachment: { kind: "image", name: "lunch.jpg" },
      }),
    ],
    IOS_RADII,
    false,
  )[0];
  expect(photo).toMatchObject({ attachment: "Photo: lunch.jpg" });
  expect(photo?.bubble.text).toBeNull();
});

const model = (overrides: r<Record<string, unknown>> = {}) =>
  ({
    network: "whatsapp",
    state: { kind: "none" },
    replyProblem: null,
    attachProblem: null,
    ...overrides,
  }) as unknown as Parameters<typeof composerNotices>[0];

test("the composer tells only what the bubbles do not: a send waiting for the network, a refusal, a reply or attachment problem", () => {
  expect(composerNotices(model())).toEqual([]);
  // On its way, sent, unconfirmed and failed sends are told by their bubbles.
  for (const kind of ["sending", "sent", "unknown", "failed"])
    expect(composerNotices(model({ state: { kind } }))).toEqual([]);
  expect(
    composerNotices(model({ state: { kind: "not_sent", refused: false } })),
  ).toEqual([]);
  const [queued] = composerNotices(
    model({ state: { kind: "queued", reason: "offline" } }),
  );
  expect(queued).toMatchObject({
    text: "Waiting for network · 1 queued",
    color: "warning",
    icon: "clock",
    tryNow: true,
  });
  const [refused] = composerNotices(
    model({ state: { kind: "not_sent", refused: true } }),
  );
  expect(refused).toMatchObject({ color: "error", tryNow: false });
  expect(refused?.text).toContain("cannot take it");
  expect(
    composerNotices(
      model({ replyProblem: "reply", attachProblem: "attach" }),
    ).map((notice) => [notice.key, notice.text]),
  ).toEqual([
    ["reply", "reply"],
    ["attach", "attach"],
  ]);
});

const place = (
  anchor: r<{ x: number; y: number }>,
  window: r<{ width: number; height: number }> = { width: 390, height: 800 },
) =>
  placePopover({
    anchor: { ...anchor, width: 14, height: 14 },
    window,
    insets: { top: 54, bottom: 34 },
    width: 300,
    margin: 12,
    gap: 4,
    arrowHeight: 9,
    arrowWidth: 20,
    radius: 18,
    minHeight: 120,
  });

test("a popover opens below its anchor with its arrow on the anchor's centre, shifted to stay inside the window", () => {
  const middle = place({ x: 188, y: 300 });
  expect(middle).toMatchObject({ side: "below", width: 300, left: 45 });
  expect(middle.edge).toBe(318);
  // The anchor's centre is 195: 150 from the popover's left edge.
  expect(middle.anchorX).toBe(150);
  expect(middle.arrowX).toBe(150);
  // Near the right edge the popover shifts left; the arrow still points at the anchor.
  const right = place({ x: 360, y: 300 });
  expect(right.left).toBe(78);
  expect(right.anchorX).toBe(289);
  expect(right.arrowX).toBeLessThanOrEqual(300 - 18 - 10);
  // Near the left edge the arrow stays off the popover's rounded corner.
  const left = place({ x: 4, y: 300 });
  expect(left.left).toBe(12);
  expect(left.anchorX).toBe(-1);
  expect(left.arrowX).toBe(28);
});

test("a popover with little room below opens above its anchor, placed from the window's bottom", () => {
  const above = place({ x: 188, y: 700 });
  expect(above.side).toBe("above");
  expect(above.edge).toBe(800 - 700 + 4);
  expect(above.maxHeight).toBeGreaterThan(300);
  const roomy = place({ x: 188, y: 100 });
  expect(roomy.side).toBe("below");
  // A narrow window narrows the popover to its margins.
  expect(place({ x: 100, y: 300 }, { width: 280, height: 800 }).width).toBe(
    256,
  );
});

test("a message's memories are asked for by its own text, cut to what the search takes, and its texts picked out by id", () => {
  expect(memoryQuery("  Lunch at 12  ")).toBe("Lunch at 12");
  expect(memoryQuery("")).toBe("");
  expect(memoryQuery("   ")).toBe("");
  expect(memoryQuery("x".repeat(400))).toHaveLength(256);
  const rows = [
    { id: "a", text: "Lunch at 12" },
    { id: "z", text: "Another message's" },
  ];
  expect(ownedTexts(rows, ["a", "b"])).toEqual(new Map([["a", "Lunch at 12"]]));
});

test("the conversation links chat settings, chat search, the chat's memories and one memory's sources by name", () => {
  const chat = { chatKey: "k".repeat(64), network: "whatsapp" } as const;
  expect(chatSettingsRoute(chat)).toEqual({
    pathname: "/chats/[chatKey]/settings",
    params: { chatKey: chat.chatKey, network: "whatsapp" },
  });
  expect(chatSearchRoute(chat)).toEqual({
    pathname: "/search",
    params: { chatKey: chat.chatKey, network: "whatsapp" },
  });
  // "View all message memories…": Search on this chat's Memories scope.
  expect(chatMemoriesRoute(chat)).toEqual({
    pathname: "/search",
    params: { chatKey: chat.chatKey, network: "whatsapp", scope: "memories" },
  });
  // Sources takes the memory, its chat and the network, as UI-05 reads them.
  expect(sourcesRoute(chat, "mem-1")).toEqual({
    pathname: "/memories/sources",
    params: { memoryId: "mem-1", chatKey: chat.chatKey, network: "whatsapp" },
  });
});

test("the attach menu points at the 44 pt circle at the composer's bottom-left, whatever stacks above it", () => {
  expect(attachButtonRect(null)).toBeNull();
  // Just the row: the composer is 44 high.
  expect(attachButtonRect({ x: 12, y: 700, width: 366, height: 44 })).toEqual({
    x: 12,
    y: 700,
    width: 44,
    height: 44,
  });
  // A reply bar and a notice above it push the row down, not the button's corner.
  expect(attachButtonRect({ x: 12, y: 600, width: 366, height: 144 })).toEqual({
    x: 12,
    y: 700,
    width: 44,
    height: 44,
  });
});

test("a memory the popover read is one the Sources sheet finds: both use the keys Search caches under", () => {
  const userId = "user-1";
  const chatKey = "k".repeat(64);
  const memory = {
    id: "mem-1",
    text: "Clinic visit for Ah Ma at 11",
    sourceStartAt: "2026-10-01T00:00:00.000Z",
    sourceEndAt: "2026-10-01T00:05:00.000Z",
    status: "active",
    supersededBy: [],
    reasons: [],
    citations: [],
  } as const;
  // The popover reads through Search's own query; only its key matters here.
  const client = {} as Parameters<typeof chatMemoriesQuery>[0];
  const cached = (text: string, items: readonly (typeof memory)[]) => ({
    getQueriesData: () =>
      [
        [chatMemoriesQuery(client, userId, chatKey, text).queryKey, items],
      ] as never,
  });
  // Found among the memories matching the message's text.
  expect(
    findCachedMemory(
      cached("Clinic at 11?", [memory]),
      userId,
      chatKey,
      "mem-1",
    ),
  ).toEqual(memory);
  // And among the chat's newest page.
  expect(
    findCachedMemory(cached("", [memory]), userId, chatKey, "mem-1"),
  ).toEqual(memory);
  // Not in another chat's, and a memory that was never read is not invented.
  expect(
    findCachedMemory(cached("", [memory]), userId, "o".repeat(64), "mem-1"),
  ).toBeNull();
  expect(findCachedMemory(cached("", []), userId, chatKey, "mem-2")).toBeNull();
});
