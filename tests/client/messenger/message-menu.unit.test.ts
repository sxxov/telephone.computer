import { afterEach, expect, test } from "bun:test";
import { pagesOf } from "../../../packages/client/messenger/src/features/conversation/memory-marks";
import {
  capabilitiesOf,
  menuActions,
  menuMemories,
  reactionPalette,
  selectionTitle,
  splitActions,
} from "../../../packages/client/messenger/src/features/conversation/message-menu";
import {
  latestAsked,
  ledgerState,
  rememberRow,
  rememberText,
  requestOf,
  startedEntry,
  type RememberEntry,
  type RememberLedger,
} from "../../../packages/client/messenger/src/features/conversation/remember-row";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  call,
  draw,
  env,
  glyphs,
  loadSource,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { contextPreview } from "./ui-native.support";
import {
  createElement,
  modifierOf,
  modifiersOf,
  mount,
  pressable,
  styleOf,
} from "./ui.support";
import { message } from "./read-model.support";

/** The platform a component that reads `Platform.OS` sees; the theme is the test's own (`useThemeKind`). */
const onIos = () => {
  env.system.os = "ios";
};
const onAndroid = () => {
  env.system.os = "android";
};

const MessageMenuView = await loadSource(
  "features/conversation/components/MessageMenuView.tsx",
  "MessageMenuView",
);

// The long-press menu (ui.md 3.3, C132): what it offers for a message, how the
// iOS context menu draws it (the reaction palette, the actions, the Memories
// section), and Remember this with its pending, saved and Undo states (P3-18).
// The message's menu is the kit's ContextMenu with the feature's items; these
// tests draw it as the system's SwiftUI menu, the renderer of a build without
// the preview module, which shows every part of the menu.

afterEach(() => {
  contextPreview.available = true;
});

const can = { canReply: true, canRemember: true };

test("the menu offers Reply, Copy, Select and Remember this, and nothing the connectors cannot do", () => {
  expect(menuActions(message(1), can)).toEqual([
    "reply",
    "copy",
    "select",
    "remember",
  ]);
  // No sending in the chat (Instagram, Messenger today): no Reply.
  expect(menuActions(message(1), { ...can, canReply: false })).toEqual([
    "copy",
    "select",
    "remember",
  ]);
  // Without a signed-in account nothing can be remembered.
  expect(menuActions(message(1), { ...can, canRemember: false })).toEqual([
    "reply",
    "copy",
    "select",
  ]);
  // A photo with no caption has no text to copy, select or remember.
  expect(menuActions(message(1, { text: "", media: "m" }), can)).toEqual([
    "reply",
  ]);
  // A removed message has no actions at all.
  expect(menuActions(message(1, { removed: true }), can)).toEqual([]);
});

const features = (over: r<Record<string, unknown>> = {}) =>
  ({
    description: null,
    disappearing: null,
    encryption: null,
    permissions: null,
    invite: false,
    leave: false,
    report: false,
    reactions: null,
    deleteForMe: false,
    star: false,
    messageInfo: false,
    ...over,
  }) as never;

const input = (over: r<Record<string, unknown>> = {}) => ({
  event: message(1),
  mine: false,
  canReply: true,
  canRemember: true,
  features: null,
  starred: false,
  ...over,
});

test("what the chat's source reports decides Forward, Message info and Star for the message", () => {
  // Forward is for a message with words or a file; the source reports nothing else for it.
  expect(capabilitiesOf(input()).canForward).toBe(true);
  expect(
    capabilitiesOf(input({ event: message(1, { removed: true }) })).canForward,
  ).toBe(false);
  // Message info is for the account's own message, where the chat reports receipts.
  const receipts = features({ messageInfo: true });
  expect(capabilitiesOf(input({ features: receipts })).canInfo).toBe(false);
  expect(
    capabilitiesOf(input({ features: receipts, mine: true })).canInfo,
  ).toBe(true);
  expect(capabilitiesOf(input({ mine: true })).canInfo).toBe(false);
  // Stars only where the source takes them, with whether this message has one.
  expect(capabilitiesOf(input()).stars).toBeUndefined();
  expect(
    capabilitiesOf(input({ features: features({ star: true }), starred: true }))
      .stars,
  ).toEqual({ starred: true });
  expect(
    menuActions(
      message(1),
      capabilitiesOf(
        input({
          features: features({ star: true, messageInfo: true }),
          mine: true,
        }),
      ),
    ),
  ).toEqual(["reply", "forward", "copy", "select", "info", "remember", "star"]);
});

test("the reaction palette is the chat's choices with the account's own marked, and none where the chat takes none", () => {
  expect(reactionPalette(features(), [], false)).toBeNull();
  expect(reactionPalette(null, [], false)).toBeNull();
  // A chat that takes any emoji offers the six; none picked until the account reacts.
  const open = reactionPalette(
    features({ reactions: { allowed: [] } }),
    [],
    false,
  );
  expect(open?.choices.map((choice) => choice.emoji)).toEqual([
    "👍",
    "❤️",
    "😂",
    "😮",
    "😢",
    "🙏",
  ]);
  expect(open).toMatchObject({ selected: null, own: null });
  // Sources keep the heart without its selector; it is the palette's heart all the same.
  const picked = reactionPalette(
    features({ reactions: { allowed: [] } }),
    [
      { emoji: "👍", count: 2, mine: false },
      { emoji: "❤", count: 1, mine: true },
    ],
    false,
  );
  expect(picked).toMatchObject({ selected: "❤️", own: "❤" });
  // A reaction made with an emoji outside the six can still be taken back, though no choice shows picked.
  const other = reactionPalette(
    features({ reactions: { allowed: [] } }),
    [{ emoji: "🔥", count: 1, mine: true }],
    false,
  );
  expect(other).toMatchObject({ selected: null, own: "🔥" });
  // A removed message takes none.
  expect(
    reactionPalette(features({ reactions: { allowed: [] } }), [], true),
  ).toBeNull();
});

const brief = (id: string, own: boolean) => ({
  id,
  text: `memory ${id}`,
  owner: own ? { kind: "own" } : { kind: "shared", tenantId: "tenant-mei" },
  spaceName: null,
});

test("the menu lists the message's first three memories and how many there are, and none without an account", () => {
  const found = {
    count: 5,
    memoryIds: ["a", "b", "c", "d", "e"],
    memories: ["a", "b", "c", "d", "e"].map((id) => brief(id, id !== "b")),
  } as never;
  const listed = menuMemories(found, true);
  expect(listed?.count).toBe(5);
  expect(listed?.entries.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
  expect(listed?.entries[1]).toMatchObject({
    owner: "shared",
    ownerId: "tenant-mei",
  });
  expect(menuMemories(found, false)).toBeNull();
  expect(menuMemories(undefined, true)).toBeNull();
  expect(
    menuMemories({ count: 0, memoryIds: [], memories: [] } as never, true),
  ).toBeNull();
});

test("Android shows Copy, Forward and Remember this on the selection bar and the rest, Reply first, in the overflow (C137)", () => {
  expect(
    splitActions([
      "reply",
      "forward",
      "copy",
      "select",
      "info",
      "remember",
      "unstar",
    ]),
  ).toEqual({
    bar: ["copy", "forward", "remember"],
    overflow: ["reply", "select", "info", "unstar"],
  });
  expect(splitActions(["copy", "remember"])).toEqual({
    bar: ["copy", "remember"],
    overflow: [],
  });
  expect(splitActions(["star"])).toEqual({ bar: [], overflow: ["star"] });
  expect(splitActions([])).toEqual({ bar: [], overflow: [] });
  // The title is the count alone, which fits one line at any text size.
  expect(selectionTitle(1)).toBe("1");
});

test("reads of a window's reactions and stars go a page at a time, and no message is dropped", () => {
  const ids = Array.from({ length: 250 }, (_, at) => `m${String(at)}`);
  const pages = pagesOf(ids);
  expect(pages.map((page) => page.length)).toEqual([100, 100, 50]);
  expect(pages.flat()).toEqual(ids);
  expect(pagesOf([])).toEqual([]);
});

// The iOS context menu.

const choices = reactionPalette(
  features({ reactions: { allowed: [] } }),
  [],
  false,
)!.choices;

/** A message's menu as the container hands it to the view, with the calls the choices make. */
function menuOf(over: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  return {
    calls,
    menu: {
      actions: [
        "reply",
        "forward",
        "copy",
        "select",
        "info",
        "remember",
        "unstar",
      ],
      palette: { choices, selected: "👍", own: "👍" },
      memories: null,
      onAction: (action: string) => calls.push(`action ${action}`),
      onReact: (emoji: string) => calls.push(`react ${emoji}`),
      onRemoveReaction: () => calls.push("remove reaction"),
      onOpenMemory: (id: string) => calls.push(`open ${id}`),
      onViewAllMemories: () => calls.push("all"),
      ...over,
    },
  };
}

function iosMenu(over: r<Record<string, unknown>> = {}) {
  useThemeKind("ios");
  onIos();
  contextPreview.available = false;
  const made = menuOf(over);
  const tree = draw(MessageMenuView, {
    menu: made.menu,
    id: "m1",
    preview: createElement("View", { testID: "preview" }),
    children: createElement("View", { testID: "bubble" }),
  });
  return { ...made, tree };
}

const items = (tree: unknown): Node => nodes(tree, "ContextMenu.Items")[0]!;

test("on iOS the bubble is the trigger of the system's context menu, and the bubble is its preview", () => {
  const { tree } = iosMenu();
  expect(nodes(tree, "SwiftHost")).toHaveLength(1);
  expect(nodes(tree, "ContextMenu")).toHaveLength(1);
  const [trigger] = nodes(tree, "ContextMenu.Trigger");
  const [preview] = nodes(tree, "ContextMenu.Preview");
  const hosted = (slot: r<Node>) =>
    nodes(slot, "View").map((node) => node.props.testID);
  expect(nodes(trigger, "SwiftRNHostView")).toHaveLength(1);
  // The bubble is one native view that reports its size, inside the host.
  const [measured] = nodes(trigger, "View");
  expect(hosted(trigger!)).toEqual([undefined, "bubble"]);
  expect(hosted(preview!)).toEqual(["preview"]);
  expect(measured?.props.collapsable).toBe(false);
  expect(typeof measured?.props.onLayout).toBe("function");
  // The system draws the lift, the blur and the haptic: no modal, backdrop or placed overlay of ours.
  expect(nodes(tree, "Modal")).toHaveLength(0);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
});

test("on iOS the menu's host is the bubble's laid-out size, outside the safe area, for its own message only (DR-18)", () => {
  useThemeKind("ios");
  onIos();
  contextPreview.available = false;
  const { menu } = menuOf();
  const props = (id: string) => ({
    menu,
    id,
    preview: createElement("View", { testID: "preview" }),
    children: createElement("View", { testID: "bubble" }),
  });
  const rig = mount(MessageMenuView, props("m1"));
  const host = () => nodes(rig.tree, "SwiftHost")[0]!;
  // A bubble under the bar or the composer is not pushed down by the safe area's inset (f8ae4b83).
  expect(host().props.ignoreSafeArea).toBe("all");
  // Before the bubble is laid out the host takes no size of its own.
  expect(host().props.style).toBeUndefined();
  const measured = nodes(
    nodes(rig.tree, "ContextMenu.Trigger")[0]!,
    "View",
  )[0]!;
  call(measured, "onLayout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 254, height: 129 } },
  });
  rig.update(props("m1"));
  expect(styleOf(host())).toMatchObject({ width: 254, height: 129 });
  // A row the list reuses for another message measures that message afresh.
  rig.update(props("m2"));
  expect(host().props.style).toBeUndefined();
});

test("the items are the reactions, then each action with its symbol, in the order the chat allows them", () => {
  const { tree, calls } = iosMenu();
  const labels = nodes(items(tree), "SwiftButton").map((button) => ({
    label: button.props.label,
    symbol: button.props.systemImage,
  }));
  expect(labels).toEqual([
    { label: "Remove reaction", symbol: ICONS.close.ios },
    { label: "Reply", symbol: ICONS.reply.ios },
    { label: "Forward", symbol: ICONS.forwardMessage.ios },
    { label: "Copy", symbol: ICONS.copy.ios },
    { label: "Select text", symbol: ICONS.selectText.ios },
    { label: "Message info", symbol: ICONS.info.ios },
    // Remember this has a cloud (C137), not the memory sparkle.
    { label: "Remember this", symbol: "cloud" },
    { label: "Unstar", symbol: ICONS.star.ios },
  ]);
  // The palette is first, before any action.
  const order = nodes(items(tree), "Picker").length;
  expect(order).toBe(1);
  for (const label of [
    "Reply",
    "Forward",
    "Copy",
    "Select text",
    "Message info",
    "Remember this",
    "Unstar",
  ])
    call(pressable(tree, label), "onPress");
  expect(calls).toEqual([
    "action reply",
    "action forward",
    "action copy",
    "action select",
    "action info",
    "action remember",
    "action unstar",
  ]);
});

test("the reactions are the system's palette with the account's own picked, and a tap reacts", () => {
  const { tree, calls } = iosMenu();
  const [picker] = nodes(items(tree), "Picker");
  expect(modifierOf(picker!, "pickerStyle").style).toBe("palette");
  expect(picker!.props.selection).toBe("👍");
  const options = nodes(picker!, "SwiftText");
  expect(options.map((option) => text(option))).toEqual(
    choices.map((choice) => choice.emoji),
  );
  expect(
    options.map(
      (option) => modifiersOf(option).find((m) => m.$type === "tag")?.tag,
    ),
  ).toEqual(choices.map((choice) => choice.emoji));
  // The palette reports a changed choice with its tag; none is no choice.
  call(picker!, "onSelectionChange", "😂");
  call(picker!, "onSelectionChange", null);
  expect(calls).toEqual(["react 😂"]);
});

test("Remove reaction takes the account's reaction back, and is not offered when it has none", () => {
  const { tree, calls } = iosMenu();
  call(pressable(tree, "Remove reaction"), "onPress");
  expect(calls).toEqual(["remove reaction"]);
  const none = iosMenu({ palette: { choices, selected: null, own: null } });
  expect(text(items(none.tree))).not.toContain("Remove reaction");
  expect(nodes(items(none.tree), "Picker")).toHaveLength(1);
  // A chat whose source takes no reactions has no palette.
  const without = iosMenu({ palette: null });
  expect(nodes(items(without.tree), "Picker")).toHaveLength(0);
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

test("the message's memories are a section inside the menu, each with its owner, and a row that opens them all", () => {
  const { tree, calls } = iosMenu({ memories: { entries, count: 5 } });
  const [section] = nodes(items(tree), "Section");
  expect(section!.props.title).toBe("Memories");
  const rows = nodes(section!, "SwiftButton");
  expect(rows).toHaveLength(3);
  // One item per memory: its words, then whose it is.
  expect(nodes(rows[0]!, "SwiftText").map((word) => text(word))).toEqual([
    "Ah Ma's clinic check-up is every second Saturday",
    "Yours",
  ]);
  expect(nodes(rows[1]!, "SwiftText").map((word) => text(word))).toEqual([
    "Mei likes tea",
    "Shared",
  ]);
  // A section's items are words only: one leading edge in the menu (AD0-21).
  expect(rows[2]!.props).toMatchObject({ label: "View all message memories…" });
  expect(rows[2]!.props.systemImage).toBeUndefined();
  call(rows[0]!, "onPress");
  call(rows[1]!, "onPress");
  call(rows[2]!, "onPress");
  expect(calls).toEqual(["open m1", "open m2", "all"]);
  // Every memory listed: no View all row. None: no section.
  const few = iosMenu({ memories: { entries, count: 2 } });
  expect(nodes(nodes(few.tree, "Section")[0], "SwiftButton")).toHaveLength(2);
  expect(nodes(iosMenu().tree, "Section")).toHaveLength(0);
});

test("nothing the connectors cannot do is listed, and a message with nothing to offer is the bubble alone", () => {
  const { tree } = iosMenu();
  const words = text(tree);
  for (const hidden of ["Delete for me", "Report"])
    expect(words).not.toContain(hidden);
  expect(glyphs(tree)).not.toContain("trash");
  const bare = iosMenu({ actions: [], palette: null, memories: null });
  expect(nodes(bare.tree, "ContextMenu")).toHaveLength(0);
  expect(nodes(bare.tree, "View").map((node) => node.props.testID)).toEqual([
    "bubble",
  ]);
  // Android has no context menu on the bubble; its menu is the selection bar.
  onAndroid();
  useThemeKind("android");
  onIos();
});

test("in a build with the preview module the same menu is its list of actions: the palette, Remove reaction, the actions and the memories as a titled section", () => {
  useThemeKind("ios");
  onIos();
  contextPreview.available = true;
  const { menu, calls } = menuOf({
    memories: { entries, count: 5 },
    actions: ["reply", "copy"],
  });
  const corners = { topLeft: 18, topRight: 18, bottomRight: 18, bottomLeft: 6 };
  const tree = draw(MessageMenuView, {
    menu,
    id: "m1",
    corners,
    preview: createElement("View", { testID: "preview" }),
    children: createElement("View", { testID: "bubble" }),
  });
  // The module lifts the bubble itself, so there is no SwiftUI host and no separate preview, and it keeps the bubble's own four corners (AD0-20).
  expect(nodes(tree, "SwiftHost")).toHaveLength(0);
  const [lifted] = nodes(tree, "ContextPreviewView");
  expect(lifted!.props.cornerRadii).toEqual(corners);
  // The message's reactions, which hang under the bubble outside it, are named for the module to lift with it, and the composer's dock for it to stay above (AD5-9, AD5-11).
  expect(lifted!.props.attachedId).toBe("reactions:m1");
  expect(lifted!.props.clearOfId).toBe("composer-dock");
  const listed = lifted!.props.actions as {
    key: string;
    title: string;
    detail?: string;
  }[];
  // The reactions are a palette of emoji, each spoken as its own label (the person's own says it takes it back).
  expect(listed.map((action) => action.title)).toEqual([
    "Remove Thumbs up reaction",
    "React with Love",
    "React with Laugh",
    "React with Surprised",
    "React with Sad",
    "React with Folded hands",
    "Remove reaction",
    "Reply",
    "Copy",
    "Ah Ma's clinic check-up is every second Saturday",
    "Mei likes tea",
    "View all message memories…",
  ]);
  // The second line of a memory is its owner, under its text.
  expect(listed.map((action) => action.detail).slice(9, 11)).toEqual([
    "Yours",
    "Shared",
  ]);
  const choose = lifted!.props.onActionChosen as (event: unknown) => void;
  for (const action of listed) choose({ nativeEvent: { key: action.key } });
  expect(calls).toEqual([
    "react 👍",
    "react ❤️",
    "react 😂",
    "react 😮",
    "react 😢",
    "react 🙏",
    "remove reaction",
    "action reply",
    "action copy",
    "open m1",
    "open m2",
    "all",
  ]);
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

test("the ledger keeps the last message changed last, which is the one the notice tells about", () => {
  let ledger: RememberLedger = new Map();
  expect(latestAsked(ledger)).toBeNull();
  const tracking = (requestId: string): RememberEntry => ({
    step: "tracking",
    requestId,
  });
  ledger = ledgerState(ledger, {
    kind: "set",
    messageId: "message-1",
    entry: { step: "starting" },
  });
  ledger = ledgerState(ledger, {
    kind: "set",
    messageId: "message-2",
    entry: { step: "starting" },
  });
  expect(latestAsked(ledger)).toBe("message-2");
  // The first message's request finishes: it is the latest change now.
  ledger = ledgerState(ledger, {
    kind: "set",
    messageId: "message-1",
    entry: tracking("r1"),
  });
  expect(latestAsked(ledger)).toBe("message-1");
  // Undo clears it, and the notice goes back to the one before.
  ledger = ledgerState(ledger, { kind: "clear", messageId: "message-1" });
  expect(latestAsked(ledger)).toBe("message-2");
  ledger = ledgerState(ledger, { kind: "clear", messageId: "message-2" });
  expect(latestAsked(ledger)).toBeNull();
});
