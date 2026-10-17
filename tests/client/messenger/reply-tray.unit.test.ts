import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { timelineRows } from "../../../packages/client/messenger/src/features/conversation/bubbles";
import type { SheetState } from "../../../packages/client/messenger/src/features/conversation/reply-sheet";
import {
  call,
  draw,
  env,
  labelled,
  loadSource,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { keyboard, onAndroid, onIos } from "./native-conversation.support";
import { createElement, mount, modifierOf } from "./ui.support";
import { message } from "./read-model.support";
import { option } from "./suggestion-options.support";

// What the reply sheet is made of on each platform (ui.md 3.4, C132): the
// platform's own sheet with its detents, what it holds at each, the room it
// takes from the timeline, and what opening it does to the keyboard. The
// suggestions' slot and the router are stand-ins: they are not what is tested.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
const resolved = (specifier: string) =>
  realpathSync(
    Bun.resolveSync(specifier, messenger("src/ui/components/Icon.tsx")),
  );

const slot: { view: Record<string, unknown>; retries: number } = {
  view: { kind: "loading" },
  retries: 0,
};
await mock.module(messenger("src/features/suggestions/api.ts"), () => ({
  useSuggestionSlot: () => ({
    view: slot.view,
    retry: () => {
      slot.retries += 1;
    },
  }),
  useRefinement: () => ({
    state: { kind: "idle" },
    dismiss: () => undefined,
    start: () => undefined,
  }),
}));
await mock.module(messenger("src/features/groups/api.ts"), () => ({
  usePaidAccount: () => ({ kind: "ready", account: { userId: "me" } }),
}));
const pushed: unknown[] = [];
await mock.module(resolved("expo-router"), () => ({
  Stack: {},
  useRouter: () => ({
    replace: () => undefined,
    push: (href: unknown) => pushed.push(href),
  }),
  useLocalSearchParams: () => env.native.params,
}));

const ReplySheetFrame = await loadSource(
  "features/conversation/components/ReplySheetFrame.tsx",
  "ReplySheetFrame",
);
const ReplyTray = await loadSource(
  "features/conversation/components/ReplyTray.tsx",
  "ReplyTray",
);
const useTray = (await loadSource(
  "features/conversation/reply-flow.ts",
  "useTray",
)) as unknown as (input: r<Record<string, unknown>>) => { inset: number };
const useReplyUi = (await loadSource(
  "features/conversation/reply-flow.ts",
  "useReplyUi",
)) as unknown as (input: r<Record<string, unknown>>) => {
  sheet: {
    state: SheetState;
    open: (target: unknown, refine?: boolean) => void;
  };
};
const { sheetDetents, sheetHeight } =
  await import("../../../packages/client/messenger/src/features/conversation/sheet-detents");

/** The strip's content: the drag indicator's room and the strip's row. */
const STRIP_ROOM = 84;

const target = {
  targetKey: "a".repeat(64),
  messageId: "message-1",
  sentAt: "2026-10-01T00:00:00.000Z",
  sequence: "1",
};
const OPEN: SheetState = { target, collapsed: false, refine: false };
const STRIP: SheetState = { target, collapsed: true, refine: false };
const CLOSED_STATE: SheetState = {
  target: null,
  collapsed: false,
  refine: false,
};

const OPTIONS = ["I can pick her up, I'll leave at 10:30", "Which clinic ah?"];

/** A reply tray over a sheet whose changes are recorded. */
function tray(
  state: SheetState,
  over: r<Record<string, unknown>> = {},
  suggested: readonly unknown[] = OPTIONS.map((value) => option(value)),
) {
  const calls: string[] = [];
  const sheet = {
    state,
    open: () => calls.push("open"),
    close: () => calls.push("close"),
    collapse: () => calls.push("collapse"),
    expand: () => calls.push("expand"),
  };
  const props = {
    sheet,
    scope: { connection: { connectionId: "c" }, chat: {}, chatKey: "chat-1" },
    drafts: {},
    original: {
      name: "Wei Jie",
      text: "Can someone pick up Ah Ma?",
      seed: "wei",
    },
    replied: null,
    keyboard: false,
    onPick: (value: string) => calls.push(`pick ${value}`),
    ...over,
  };
  slot.view = { kind: "options", options: suggested };
  return { props, calls, shown: mount(ReplyTray, props) };
}

const detents = (tree: unknown) =>
  modifierOf(nodes(tree, "Group")[0]!, "presentationDetents") as unknown as {
    detents: readonly Record<string, number>[];
    selection: Record<string, number>;
    onSelectionChange: (detent: unknown) => void;
  };

test("the sheet's heights: the strip is its row and the drag indicator's room over the home indicator, and half is half the screen", () => {
  expect(sheetHeight(true, { height: 800 }, 34)).toBe(STRIP_ROOM + 34);
  expect(sheetHeight(true, { height: 1000 }, 34)).toBe(STRIP_ROOM + 34);
  expect(sheetHeight(false, { height: 800 }, 34)).toBe(400);
  expect(sheetHeight(false, { height: 801 }, 0)).toBe(401);
  // The detents the system gets say the same, smallest first.
  expect(sheetDetents(34)).toEqual([
    { height: STRIP_ROOM + 34 },
    { fraction: 0.5 },
  ]);
});

test("on iOS the sheet is the system's with a strip and a half-screen detent, the timeline usable behind it at both, and a drag indicator", () => {
  useThemeKind("ios-glass");
  env.insets.bottom = 34;
  const { shown } = tray(OPEN);
  const [sheet] = nodes(shown.tree, "BottomSheet");
  expect(sheet?.props.isPresented).toBe(true);
  const group = nodes(sheet, "Group")[0]!;
  const set = detents(shown.tree);
  expect(set.detents).toEqual([{ height: STRIP_ROOM + 34 }, { fraction: 0.5 }]);
  // Expanded, it rests at half; collapsed, at the strip.
  expect(set.selection).toEqual({ fraction: 0.5 });
  expect(detents(tray(STRIP).shown.tree).selection).toEqual({
    height: STRIP_ROOM + 34,
  });
  expect(modifierOf(group, "presentationBackgroundInteraction")).toMatchObject({
    interaction: "enabled",
  });
  expect(modifierOf(group, "presentationDragIndicator")).toMatchObject({
    visibility: "visible",
  });
  // Its content is React Native views hosted in the sheet.
  expect(nodes(sheet, "RNHostView")).toHaveLength(1);
  expect(nodes(shown.tree, "GlassView")).toHaveLength(0);
});

test("dragging the sheet between its detents collapses and expands it, and dragging it down from the strip closes it", () => {
  useThemeKind("ios-glass");
  const { shown, calls } = tray(OPEN);
  const { onSelectionChange } = detents(shown.tree);
  onSelectionChange({ height: STRIP_ROOM + 34 });
  onSelectionChange({ fraction: 0.5 });
  onSelectionChange("medium");
  expect(calls).toEqual(["collapse", "expand", "expand"]);
  const [sheet] = nodes(shown.tree, "BottomSheet");
  call(sheet!, "onIsPresentedChange", true);
  expect(calls).toHaveLength(3);
  call(sheet!, "onIsPresentedChange", false);
  expect(calls.at(-1)).toBe("close");
});

test("open and expanded the sheet holds the real reply, the suggestions and the refine row, scrolling inside it; tapping a suggestion fills the composer and closes the sheet", () => {
  useThemeKind("ios-glass");
  const { shown, calls } = tray(OPEN, {
    replied: { name: "Daniel", text: "I'm near there, I can go" },
  });
  const words = text(shown.tree);
  expect(words).toContain("Daniel already replied");
  expect(words).toContain("Suggested replies");
  expect(words).toContain(OPTIONS[0] ?? "");
  expect(labelled(shown.tree, "Refine with a prompt")).toHaveLength(1);
  const [scroll] = nodes(shown.tree, "ScrollView");
  expect(scroll?.props.keyboardShouldPersistTaps).toBe("handled");
  call(labelled(shown.tree, OPTIONS[1]!)[0]!, "onPress");
  expect(calls).toEqual([`pick ${OPTIONS[1]}`, "close"]);
});

test("collapsed, the sheet holds the strip, and tapping it expands the sheet", () => {
  useThemeKind("ios-glass");
  const { shown, calls } = tray(STRIP);
  expect(text(shown.tree)).toContain("Wei Jie");
  expect(text(shown.tree)).not.toContain("Suggested replies");
  const button = labelled(
    shown.tree,
    "Show 2 reply suggestions for Wei Jie's message",
  )[0]!;
  call(button, "onPress");
  expect(calls).toEqual(["expand"]);
});

test("a message older than the loaded pages is named as an earlier message in the strip", () => {
  useThemeKind("ios-glass");
  const { shown } = tray(STRIP, { original: null });
  expect(text(shown.tree)).toContain("Earlier message");
});

test("the sheet's content stays while the system sheet slides away, and the sheet is never unmounted", () => {
  useThemeKind("ios-glass");
  const open = tray(OPEN);
  expect(text(open.shown.tree)).toContain("Suggested replies");
  open.shown.update({
    ...open.props,
    sheet: { ...open.props.sheet, state: CLOSED_STATE },
    original: null,
  });
  const [sheet] = nodes(open.shown.tree, "BottomSheet");
  expect(sheet?.props.isPresented).toBe(false);
  expect(text(open.shown.tree)).toContain("Suggested replies");
  // A tray that was never opened has nothing to keep.
  const never = tray(CLOSED_STATE);
  expect(nodes(never.shown.tree, "BottomSheet")[0]?.props.isPresented).toBe(
    false,
  );
  expect(text(never.shown.tree)).toBe("");
});

test("a suggestion that came from one memory opens that memory's sources from the sheet, and another owner's memory names its owner", () => {
  useThemeKind("ios-glass");
  const { shown } = tray(OPEN, {}, [
    option("Mine", [{ ownerId: "me", memoryId: "mem-1" }]),
    option("Theirs", [{ ownerId: "user-2", memoryId: "mem-2" }]),
  ]);
  pushed.length = 0;
  const chips = nodes(shown.tree, "Pressable").filter((node) =>
    String(node.props.accessibilityLabel).endsWith("Opens its sources"),
  );
  expect(chips).toHaveLength(2);
  call(chips[0]!, "onPress");
  call(chips[1]!, "onPress");
  expect(pushed).toEqual([
    { pathname: "/memories/sources", params: { memoryId: "mem-1" } },
    {
      pathname: "/memories/sources",
      params: { memoryId: "mem-2", owner: "user-2" },
    },
  ]);
});

test("on Android the sheet is Material's modal bottom sheet, composed only while it is open, with the same content at one height", () => {
  useThemeKind("android");
  onAndroid();
  const closed = tray(CLOSED_STATE);
  expect(nodes(closed.shown.tree, "ModalBottomSheet")).toHaveLength(0);
  const open = tray(OPEN);
  const [sheet] = nodes(open.shown.tree, "ModalBottomSheet");
  expect(sheet).toBeDefined();
  call(sheet!, "onDismissRequest");
  expect(open.calls).toEqual(["close"]);
  expect(nodes(sheet, "ComposeRNHostView")[0]?.props.matchContents).toEqual({
    vertical: true,
  });
  expect(text(open.shown.tree)).toContain("Suggested replies");
  // It has no strip: a collapsed state still draws the sheet's content.
  const collapsed = tray(STRIP);
  expect(text(collapsed.shown.tree)).toContain("Suggested replies");
  expect(nodes(collapsed.shown.tree, "BottomSheet")).toHaveLength(0);
  onIos();
});

test("the frame is only the platform's sheet: it reports what the person does and holds no state", () => {
  useThemeKind("ios-glass");
  env.insets.bottom = 0;
  const calls: string[] = [];
  const tree = draw(ReplySheetFrame, {
    open: false,
    collapsed: false,
    onCollapsed: (collapsed: boolean) =>
      calls.push(`collapsed ${String(collapsed)}`),
    onClose: () => calls.push("close"),
    children: createElement("View", { testID: "content" }),
  });
  expect(nodes(tree, "BottomSheet")[0]?.props.isPresented).toBe(false);
  expect(detents(tree).detents).toEqual([
    { height: STRIP_ROOM },
    { fraction: 0.5 },
  ]);
  detents(tree).onSelectionChange({ height: STRIP_ROOM });
  expect(calls).toEqual(["collapsed true"]);
  env.insets.bottom = 34;
});

// The room the sheet takes from the timeline.

const rows = timelineRows(
  [message(1), message(2)],
  "me",
  Date.parse(message(2).sentAt),
  null,
);

function trayRoom(state: SheetState, bottom: number) {
  const revealed: string[] = [];
  const seen: { current: { inset: number } } = { current: { inset: -1 } };
  const probe = () => {
    seen.current = useTray({
      sheet: { state },
      anchor: {
        reveal: (index: number, clearance: number) =>
          revealed.push(`${String(index)} ${String(clearance)}`),
      },
      rows,
      bottom,
    });
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  return { revealed, seen, shown };
}

test("the open sheet's room is its height from the screen's bottom, less what the composer already takes, and the message is lifted above it", () => {
  useThemeKind("ios-glass");
  env.insets.bottom = 34;
  env.window.height = 800;
  // Half the screen is 400; with 8 above it the content ends 408 from the bottom, the composer's 100 of it already there.
  const half = trayRoom(OPEN, 100);
  expect(half.seen.current.inset).toBe(308);
  expect(half.revealed).toEqual(["1 408"]);
  // The strip is 118 high with the home indicator: past the composer's room by 26 here.
  const strip = trayRoom(STRIP, 100);
  expect(strip.seen.current.inset).toBe(STRIP_ROOM + 34 + 8 - 100);
  // A collapsed sheet does not scroll the message back under itself.
  expect(strip.revealed).toEqual([]);
  // Closed, it takes nothing.
  const closed = trayRoom(CLOSED_STATE, 100);
  expect(closed.seen.current.inset).toBe(0);
  expect(closed.revealed).toEqual([]);
  // A composer taller than the strip leaves nothing to add.
  expect(trayRoom(STRIP, 400).seen.current.inset).toBe(0);
});

// What opening the sheet does to the keyboard.

function replyUi(over: r<Record<string, unknown>> = {}) {
  const seen: { current: ReturnType<typeof useReplyUi> | null } = {
    current: null,
  };
  const probe = () => {
    seen.current = useReplyUi({
      composer: { replyTo: null, canReply: true, selectReply: () => undefined },
      events: [message(1)],
      replyable: new Map(),
      scope: null,
      scroll: {
        onScrollBeginDrag: () => undefined,
        onScrollEndDrag: () => undefined,
        onMomentumScrollBegin: () => undefined,
        onMomentumScrollEnd: () => undefined,
      },
      keyboard: false,
      ...over,
    });
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  return { seen, shown };
}

test("opening the sheet puts away a keyboard left up from typing, but not the one the wand asks for", () => {
  keyboard.dismissed = 0;
  const typing = replyUi({ keyboard: true });
  typing.seen.current?.sheet.open(target, false);
  typing.shown.update({});
  typing.shown.flush();
  expect(keyboard.dismissed).toBe(1);
  // The refine prompt asks for its own keyboard: the one that is up stays.
  const wand = replyUi({ keyboard: true });
  wand.seen.current?.sheet.open(target, true);
  wand.shown.update({});
  wand.shown.flush();
  expect(keyboard.dismissed).toBe(1);
  keyboard.state = { isVisible: false, height: 0 };
});
