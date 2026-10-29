import { expect, test } from "bun:test";
import type { SendRecord } from "@common/contracts/native/send";
import { sparkleTone } from "../../../packages/client/messenger/src/features/conversation/bubble-view";
import { sparkleRoom } from "../../../packages/client/messenger/src/ui/domain/conversation/bubbleTypes";
import type { BubbleView } from "../../../packages/client/messenger/src/features/conversation/bubble-view";
import {
  memoryEntries,
  memoryWindowIds,
} from "../../../packages/client/messenger/src/features/conversation/memory-marks";
import {
  chatMemoriesRoute,
  chatSearchRoute,
  chatSettingsRoute,
  sourcesRoute,
} from "../../../packages/client/messenger/src/features/conversation/routes";
import type { MemoryBrief } from "../../../packages/client/messenger/src/features/memories/actions";
import { composerNotices } from "../../../packages/client/messenger/src/features/composer/notices";
import { IOS_RADII } from "../../../packages/client/messenger/src/ui/theme/scale";
import { message } from "./read-model.support";

// What the conversation decides before it draws: which memories to read, what
// each send's mark is, and what the composer says.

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

test("a popover shows the first two memories with the text the server listed, and names another member's memory by its owner", () => {
  const brief = (
    id: string,
    owner: MemoryBrief["owner"],
    text = `Memory ${id}`,
  ): MemoryBrief => ({ id, text, owner, spaceName: null });
  const mei = {
    kind: "member",
    tenantId: "user-mei",
    name: "A Space member",
  } as const;
  expect(
    memoryEntries([
      brief("a", { kind: "own" }, "Lunch at 12"),
      brief("b", mei, "Mei likes tea"),
      brief("c", { kind: "own" }),
    ]),
  ).toEqual([
    { id: "a", text: "Lunch at 12", owner: "yours", ownerId: null },
    { id: "b", text: "Mei likes tea", owner: "shared", ownerId: "user-mei" },
  ]);
  expect(memoryEntries([])).toEqual([]);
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
    sentAt: 0,
    edited: false,
    status: null,
    photo: false,
    label: "hi",
    ...overrides,
  };
}

test("the sparkle takes room on the name line, else the quote, else the text; a bare photo carries it on the photo", () => {
  const name = { text: "Ana", note: null };
  const quote = { kind: "earlier" } as const;
  expect(sparkleRoom(view({ name }), true)).toBe("name");
  expect(sparkleRoom(view({ name, quote }), true)).toBe("name");
  expect(sparkleRoom(view({ quote }), true)).toBe("quote");
  expect(sparkleRoom(view({}), true)).toBe("text");
  expect(sparkleRoom(view({ photo: true, text: null }), true)).toBe("none");
  expect(sparkleRoom(view({ name }), false)).toBe("none");
  // It is the bubble's own text colour on the user's bubble, the fixed white on a bare photo's dark pill (whoever sent it), and tinted elsewhere.
  expect(sparkleTone(view({ mine: true }))).toBe("onBubble");
  expect(sparkleTone(view({ photo: true, text: null }))).toBe("onFixed");
  expect(sparkleTone(view({ mine: true, photo: true, text: null }))).toBe(
    "onFixed",
  );
  expect(sparkleTone(view({ mine: true, photo: true, name }))).toBe("onBubble");
  expect(sparkleTone(view({ photo: true, name }))).toBe("tint");
  expect(sparkleTone(view({ photo: true, quote }))).toBe("tint");
  expect(sparkleTone(view({}))).toBe("tint");
});

const model = (overrides: r<Record<string, unknown>> = {}) =>
  ({
    network: "whatsapp",
    state: { kind: "none" },
    queuedHeld: false,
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
    model({ state: { kind: "queued", reason: "offline" }, queuedHeld: true }),
  );
  expect(queued).toMatchObject({
    text: "Waiting for network · 1 queued",
    tone: "warning",
    tryNow: true,
  });
  // The wait is the kit's snackbar, which has no glyph (T17).
  expect(queued).not.toHaveProperty("icon");
  const [refused] = composerNotices(
    model({ state: { kind: "not_sent", refused: true } }),
  );
  expect(refused).toMatchObject({ tone: "destructive", tryNow: false });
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

test("the conversation links chat settings, chat search, the chat's memories and one memory's sources by name", () => {
  const chat = { chatKey: "k".repeat(64), network: "whatsapp" } as const;
  expect(chatSettingsRoute(chat)).toEqual({
    pathname: "/chat-settings/[chatKey]",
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
  // Sources reads the memory by id; another member's memory names its owner.
  expect(sourcesRoute("mem-1", null)).toEqual({
    pathname: "/memories/sources",
    params: { memoryId: "mem-1" },
  });
  expect(sourcesRoute("mem-2", "user-mei")).toEqual({
    pathname: "/memories/sources",
    params: { memoryId: "mem-2", owner: "user-mei" },
  });
});
