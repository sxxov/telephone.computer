import { expect, test } from "bun:test";
import {
  menuActions,
  placeMenu,
} from "../../../packages/client/messenger/src/features/conversation/message-menu";
import {
  ledgerState,
  rememberRow,
  rememberText,
  requestOf,
  startedEntry,
  type RememberEntry,
  type RememberLedger,
} from "../../../packages/client/messenger/src/features/conversation/remember-row";
import {
  call,
  draw,
  glyphs,
  labelled,
  loadSource,
  nodes,
  styleOf,
  text,
  env,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { createElement, type ThemeKind } from "./ui.support";
import { message } from "./read-model.support";

const MessageMenuView = await loadSource(
  "features/conversation/components/MessageMenuView.tsx",
  "MessageMenuView",
);
const MemoriesGroup = await loadSource(
  "features/conversation/components/MemoriesGroup.tsx",
  "MemoriesGroup",
);
const RememberRowView = await loadSource(
  "features/conversation/components/RememberRowView.tsx",
  "RememberRowView",
);

// The long-press menu (ui.md 3.3): what it offers, where it sits, what it draws,
// and Remember this with its pending, saved and Undo states (P3-18).

const can = { canReply: true, canRemember: true };

test("the menu offers Reply, Copy and Remember this, and nothing the connectors cannot do", () => {
  expect(menuActions(message(1), can)).toEqual(["reply", "copy", "remember"]);
  // No sending in the chat (Instagram, Messenger today): no Reply.
  expect(menuActions(message(1), { ...can, canReply: false })).toEqual([
    "copy",
    "remember",
  ]);
  // Without a signed-in account nothing can be remembered.
  expect(menuActions(message(1), { ...can, canRemember: false })).toEqual([
    "reply",
    "copy",
  ]);
  // A photo with no caption has no text to copy or remember.
  expect(menuActions(message(1, { text: "", media: "m" }), can)).toEqual([
    "reply",
  ]);
  // A removed message has no actions at all.
  expect(menuActions(message(1, { removed: true }), can)).toEqual([]);
});

const window = { width: 390, height: 844 };
const insets = { top: 54, bottom: 34 };
const rect = (y: number, x = 60, width = 240, height = 52) => ({
  x,
  y,
  width,
  height,
});
const place = (overrides: r<Record<string, unknown>>) =>
  placeMenu({
    rect: rect(300),
    mine: false,
    stackHeight: 300,
    window,
    insets,
    margin: 16,
    width: 300,
    ...overrides,
  });

test("the bubble stays where it was pressed and the stack lifts only as far as it must", () => {
  expect(place({}).top).toBe(300);
  // Pressed low, the whole stack moves up to fit above the home indicator.
  expect(place({ rect: rect(700) }).top).toBe(844 - 34 - 16 - 300);
  // A stack taller than the window starts below the status bar.
  expect(place({ rect: rect(700), stackHeight: 900 }).top).toBe(54 + 16);
  // Pressed high, it never goes under the status bar.
  expect(place({ rect: rect(10) }).top).toBe(70);
});

test("the menu lines up with the bubble's side and keeps to the window's edges", () => {
  expect(place({})).toMatchObject({ menuLeft: 60, menuWidth: 300 });
  // The user's own bubble is on the right: the menu's right edge is the bubble's.
  expect(place({ mine: true, rect: rect(300, 120, 254) }).menuLeft).toBe(74);
  // Never off the screen on either side.
  expect(place({ rect: rect(300, 200) }).menuLeft).toBe(390 - 16 - 300);
  expect(place({ mine: true, rect: rect(300, 20, 100) }).menuLeft).toBe(16);
  // A narrow window narrows the menu.
  expect(place({ window: { width: 300, height: 600 } }).menuWidth).toBe(268);
});

function menu(
  overrides: r<Record<string, unknown>> = {},
  kind: ThemeKind = "ios-glass",
) {
  const calls: string[] = [];
  const props = {
    press: {
      event: message(1),
      mine: false,
      rect: rect(300),
      indent: 44,
      lift: () => createElement("View", { testID: "lifted-bubble" }),
    },
    placement: { top: 300, menuLeft: 60, menuWidth: 300 },
    windowWidth: 390,
    bottomRoom: 50,
    actions: ["reply", "copy", "remember"],
    remember: createElement("View", { testID: "remember-row" }),
    memories: createElement("View", { testID: "memories-group" }),
    onReply: () => calls.push("reply"),
    onCopy: () => calls.push("copy"),
    onClose: () => calls.push("close"),
    onStackHeight: (height: number) => calls.push(`height ${String(height)}`),
    ...overrides,
  };
  useThemeKind(kind);
  return { tree: draw(MessageMenuView, props), calls };
}

test("the menu is a transparent modal over a blurred, dimmed timeline that a tap closes", () => {
  const { tree, calls } = menu();
  expect(nodes(tree, "Modal")[0]?.props).toMatchObject({
    transparent: true,
    visible: true,
    animationType: "fade",
  });
  // The blur and dim: glass tinted with the scrim, over the whole screen.
  const backdrop = nodes(tree, "GlassView")[0]!;
  expect(backdrop.props.tintColor).toBe(env.theme.colors.scrim);
  expect(styleOf(backdrop)).toMatchObject({ borderTopLeftRadius: 0 });
  const close = labelled(tree, "Close message options")[0]!;
  expect(styleOf(close)).toMatchObject({
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  });
  call(close, "onPress");
  call(nodes(tree, "Modal")[0]!, "onRequestClose");
  expect(calls).toEqual(["close", "close"]);
});

test("on Android, which has no glass, the backdrop is the scrim alone", () => {
  for (const kind of ["android", "android-dark"] as const) {
    const { tree } = menu({}, kind);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(
      nodes(tree, "View").some(
        (node) => styleOf(node).backgroundColor === env.theme.colors.scrim,
      ),
    ).toBe(true);
  }
});

test("the bubble is lifted and a little larger, in a row as wide as the timeline's", () => {
  const { tree } = menu();
  const row = nodes(tree, "View").find(
    (node) =>
      (node.props.children as Node | undefined)?.props?.testID ===
      "lifted-bubble",
  )!;
  expect(styleOf(row)).toMatchObject({
    marginLeft: 16,
    width: 358,
    paddingLeft: 44,
    transform: [{ scale: 1.04 }],
  });
  // The user's own bubble lifts from its right edge.
  const mine = menu({
    press: {
      event: message(1),
      mine: true,
      rect: rect(300, 100, 254),
      indent: 0,
      lift: () => createElement("View", { testID: "lifted-bubble" }),
    },
  });
  const own = nodes(mine.tree, "View").find(
    (node) =>
      (node.props.children as Node | undefined)?.props?.testID ===
      "lifted-bubble",
  )!;
  expect(styleOf(own)).toMatchObject({
    justifyContent: "flex-end",
    paddingLeft: 0,
  });
});

test("the action menu lists Reply, Copy and Remember this in order, with its glyphs, and the memories group after it", () => {
  const { tree, calls } = menu();
  const group = labelled(tree, "Message actions")[0]!;
  const items = nodes(group, "Pressable");
  expect(items.map((item) => item.props.accessibilityLabel)).toEqual([
    "Reply",
    "Copy",
  ]);
  expect(glyphs(items[0])).toEqual(["reply"]);
  expect(glyphs(items[1])).toEqual(["copy"]);
  call(items[0]!, "onPress");
  call(items[1]!, "onPress");
  expect(calls).toEqual(["reply", "copy"]);
  expect(
    nodes(group, "View").some((node) => node.props.testID === "remember-row"),
  ).toBe(true);
  expect(nodes(tree, "View").map((node) => node.props.testID)).toContain(
    "memories-group",
  );
});

test("nothing the connectors cannot do is listed: no reactions, Forward, Message info or Delete for me", () => {
  const { tree } = menu();
  const words = text(tree);
  for (const hidden of [
    "Forward",
    "Message info",
    "Delete for me",
    "Love",
    "Thumbs up",
    "Laugh",
    "Surprised",
    "Sad",
    "Emphasise",
  ])
    expect(words).not.toContain(hidden);
  expect(labelled(tree, "Reactions")).toHaveLength(0);
  expect(glyphs(tree)).not.toContain("forwardMessage");
  expect(glyphs(tree)).not.toContain("trash");
  expect(glyphs(tree)).not.toContain("heart");
});

test("a chat that cannot send has no Reply row, and a message with no actions draws no menu group", () => {
  const { tree } = menu({ actions: ["copy"] });
  expect(
    nodes(labelled(tree, "Message actions")[0], "Pressable").map(
      (item) => item.props.accessibilityLabel,
    ),
  ).toEqual(["Copy"]);
  expect(labelled(menu({ actions: [] }).tree, "Message actions")).toHaveLength(
    0,
  );
});

test("the menu reports its height so it can be lifted to fit, and closes on the escape gesture", () => {
  const { tree, calls } = menu();
  const stack = nodes(tree, "View").find(
    (node) => node.props.accessibilityViewIsModal === true,
  )!;
  call(stack, "onLayout", { nativeEvent: { layout: { height: 312 } } });
  call(stack, "onAccessibilityEscape");
  expect(calls).toEqual(["height 312", "close"]);
});

const entries = [
  {
    id: "m1",
    text: "Ah Ma's clinic check-up is every second Saturday",
    owner: "yours" as const,
    ownerId: null,
  },
  {
    id: "m2",
    text: "Mei likes tea",
    owner: "shared" as const,
    ownerId: "user-mei",
  },
];

test("the Memories group titles itself and lists each memory with its owner chip and a chevron that opens its sources", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(MemoriesGroup, {
    entries,
    count: 2,
    onOpenMemory: (id: string) => calls.push(`open ${id}`),
    onViewAll: () => calls.push("all"),
    layout: { marginTop: 8, marginLeft: 60, width: 300 },
  });
  const group = labelled(tree, "Memories");
  expect(group.length).toBeGreaterThan(0);
  expect(text(tree)).toContain("Memories");
  const rows = nodes(tree, "Pressable");
  expect(rows).toHaveLength(2);
  expect(rows[0]?.props.accessibilityLabel).toBe(
    "Ah Ma's clinic check-up is every second Saturday. Yours",
  );
  // Another member's memory is read as the server listed it, with its owner chip.
  expect(rows[1]?.props.accessibilityLabel).toBe("Mei likes tea. Shared");
  expect(glyphs(rows[0])).toEqual(["forward"]);
  call(rows[0]!, "onPress");
  call(rows[1]!, "onPress");
  expect(calls).toEqual(["open m1", "open m2"]);
});

test("more memories than rows add a View all row", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = draw(MemoriesGroup, {
    entries,
    count: 5,
    onOpenMemory: () => undefined,
    onViewAll: () => calls.push("all"),
  });
  const rows = nodes(tree, "Pressable");
  expect(rows).toHaveLength(3);
  expect(rows[2]?.props.accessibilityLabel).toBe("View all message memories…");
  call(rows[2]!, "onPress");
  expect(calls).toEqual(["all"]);
});

// Remember this.

const progress = (state: string, memoryId?: string) =>
  ({
    kind: "status",
    state,
    ...(memoryId === undefined ? {} : { memoryId }),
  }) as never;

test("a message not asked about is Remember this", () => {
  expect(rememberRow(undefined, null)).toEqual({ kind: "idle" });
  expect(rememberText({ kind: "idle" }, "Family")).toBe("Remember this");
});

test("asking and a pending request show a pending state until the request finishes", () => {
  expect(rememberRow({ step: "starting" }, null)).toEqual({ kind: "saving" });
  const tracking: RememberEntry = { step: "tracking", requestId: "r1" };
  expect(rememberRow(tracking, undefined)).toEqual({ kind: "saving" });
  expect(rememberRow(tracking, progress("pending"))).toEqual({
    kind: "saving",
  });
  expect(rememberText({ kind: "saving" }, "Family")).toBe(
    "Saving to Family memories…",
  );
  expect(rememberText({ kind: "saving" }, null)).toBe(
    "Saving to your memories…",
  );
});

test("a finished request confirms where it was saved: the Space's memories, or the user's own", () => {
  const tracking: RememberEntry = { step: "tracking", requestId: "r1" };
  const saved = rememberRow(tracking, progress("done", "memory-1"));
  expect(saved).toEqual({
    kind: "saved",
    memoryId: "memory-1",
    undoFailed: false,
  });
  expect(rememberText(saved, "Family")).toBe("Saved to Family memories");
  expect(rememberText(saved, null)).toBe("Saved to your memories");
});

test("a request that made no memory, or failed, says so; the failure can be asked again", () => {
  const tracking: RememberEntry = { step: "tracking", requestId: "r1" };
  expect(rememberRow(tracking, progress("nothing_to_remember"))).toEqual({
    kind: "nothing",
  });
  expect(rememberText({ kind: "nothing" }, null)).toBe(
    "Nothing to remember in this message",
  );
  for (const ended of [progress("failed"), { kind: "not_found" } as never])
    expect(rememberRow(tracking, ended)).toEqual({
      kind: "failed",
      text: "Couldn't save. Try again",
    });
});

test("how the server answered the ask decides the entry", () => {
  expect(startedEntry({ kind: "requested", requestId: "r1" })).toEqual({
    step: "tracking",
    requestId: "r1",
  });
  // An open request for the message is followed, not asked for twice.
  expect(startedEntry({ kind: "existing", requestId: "r0" })).toEqual({
    step: "tracking",
    requestId: "r0",
  });
  // A message that already has a memory of the person's own is saved, with no request.
  expect(
    startedEntry({ kind: "already_remembered", memoryId: "memory-1" }),
  ).toEqual({ step: "saved", memoryId: "memory-1", undoFailed: false });
  expect(startedEntry({ kind: "not_found" })).toMatchObject({
    step: "failed",
    text: "This chat is still syncing. Try again",
  });
  expect(startedEntry({ kind: "too_many_open" })).toMatchObject({
    step: "failed",
    text: "Too many saves are waiting. Try again soon",
  });
  for (const kind of ["unavailable", "unsupported"] as const)
    expect(startedEntry({ kind })).toEqual({
      step: "failed",
      text: "Couldn't save. Try again",
    });
});

test("Undo is a step of its own: it shows undoing, and a failed Undo keeps the saved memory to try again", () => {
  expect(rememberRow({ step: "undoing", requestId: "r1" }, null)).toEqual({
    kind: "undoing",
  });
  expect(rememberText({ kind: "undoing" }, null)).toBe("Undoing…");
  const failed = rememberRow(
    { step: "undo_failed", requestId: "r1" },
    progress("done", "memory-1"),
  );
  expect(failed).toEqual({
    kind: "saved",
    memoryId: "memory-1",
    undoFailed: true,
  });
  expect(rememberText(failed, "Family")).toBe("Couldn't undo. Try again");
  // A memory that was already there has no request: it is saved, and its Undo can fail and be tried again.
  expect(
    rememberRow(
      { step: "saved", memoryId: "memory-2", undoFailed: false },
      null,
    ),
  ).toEqual({ kind: "saved", memoryId: "memory-2", undoFailed: false });
  expect(
    rememberRow(
      { step: "saved", memoryId: "memory-2", undoFailed: true },
      null,
    ),
  ).toEqual({ kind: "saved", memoryId: "memory-2", undoFailed: true });
  expect(rememberRow({ step: "undoing", requestId: null }, null)).toEqual({
    kind: "undoing",
  });
  expect(
    requestOf({ step: "saved", memoryId: "memory-2", undoFailed: false }),
  ).toBeNull();
  expect(requestOf({ step: "undoing", requestId: null })).toBeNull();
});

test("the ledger keeps one entry per message and clearing returns the row to Remember this", () => {
  let ledger: RememberLedger = new Map();
  ledger = ledgerState(ledger, {
    kind: "set",
    messageId: "message-1",
    entry: { step: "tracking", requestId: "r1" },
  });
  ledger = ledgerState(ledger, {
    kind: "set",
    messageId: "message-2",
    entry: { step: "starting" },
  });
  expect(requestOf(ledger.get("message-1"))).toBe("r1");
  expect(requestOf(ledger.get("message-2"))).toBeNull();
  expect(requestOf({ step: "failed", text: "x" })).toBeNull();
  expect(requestOf({ step: "undoing", requestId: "r9" })).toBe("r9");
  expect(requestOf(undefined)).toBeNull();
  const after = ledgerState(ledger, { kind: "clear", messageId: "message-1" });
  expect(rememberRow(after.get("message-1"), progress("done", "m"))).toEqual({
    kind: "idle",
  });
  // The earlier ledger is untouched.
  expect(ledger.has("message-1")).toBe(true);
});

function row(
  rowView: r<Record<string, unknown>>,
  space: string | null = "Family",
) {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(RememberRowView, {
    row: rowView,
    space,
    onRemember: () => calls.push("remember"),
    onUndo: (memoryId: string) => calls.push(`undo ${memoryId}`),
  });
  return { tree, calls };
}

test("Remember this is the tint row with the Memory icon, and tapping it asks", () => {
  const { tree, calls } = row({ kind: "idle" });
  const item = nodes(tree, "Pressable")[0]!;
  expect(item.props).toMatchObject({
    accessibilityRole: "menuitem",
    accessibilityLabel: "Remember this",
  });
  expect(glyphs(item)).toEqual(["memory"]);
  call(item, "onPress");
  expect(calls).toEqual(["remember"]);
});

test("a saved row confirms in words with a Check and offers Undo, which takes that memory back", () => {
  const { tree, calls } = row({
    kind: "saved",
    memoryId: "memory-1",
    undoFailed: false,
  });
  expect(text(tree)).toContain("Saved to Family memories");
  expect(glyphs(tree)).toContain("check");
  const undo = nodes(tree, "Pressable").find(
    (item) => item.props.accessibilityLabel === "Undo remember this",
  )!;
  expect(text(undo)).toBe("Undo");
  call(undo, "onPress");
  expect(calls).toEqual(["undo memory-1"]);
  // A chat in no Space saves to the user's own memories.
  expect(
    text(row({ kind: "saved", memoryId: "m", undoFailed: false }, null).tree),
  ).toContain("Saved to your memories");
});

test("while saving there is a pending line and no Undo, since nothing exists to take back", () => {
  for (const kind of ["saving", "undoing", "nothing"]) {
    const { tree } = row({ kind });
    expect(nodes(tree, "Pressable")).toHaveLength(0);
    expect(
      nodes(tree, "View").some(
        (node) => node.props.accessibilityLiveRegion === "polite",
      ),
    ).toBe(true);
  }
  expect(text(row({ kind: "saving" }).tree)).toContain(
    "Saving to Family memories…",
  );
});

test("a failed row says why and asks again when tapped", () => {
  const { tree, calls } = row({
    kind: "failed",
    text: "Too many saves are waiting. Try again soon",
  });
  const item = nodes(tree, "Pressable")[0]!;
  expect(item.props.accessibilityLabel).toBe(
    "Too many saves are waiting. Try again soon",
  );
  call(item, "onPress");
  expect(calls).toEqual(["remember"]);
});

test("the reactions the chat takes sit above the lifted bubble, and a chat that takes none shows none", () => {
  const { tree } = menu({
    reactions: createElement("View", { testID: "reactions-row" }),
  });
  const order = nodes(tree, "View").map((node) => node.props.testID);
  expect(order.indexOf("reactions-row")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("reactions-row")).toBeLessThan(
    order.indexOf("lifted-bubble"),
  );
  expect(
    nodes(menu().tree, "View").some(
      (node) => node.props.testID === "reactions-row",
    ),
  ).toBe(false);
});
