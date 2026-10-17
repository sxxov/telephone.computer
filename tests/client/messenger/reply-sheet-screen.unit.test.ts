import { expect, mock, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { timelineRows } from "../../../packages/client/messenger/src/features/conversation/bubbles";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import type { SheetState } from "../../../packages/client/messenger/src/features/conversation/reply-sheet";
import {
  call,
  env,
  labelled,
  loadSource,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { keyboard } from "./native-conversation.support";
import { createElement, mount } from "./ui.support";
import { message } from "./read-model.support";
import { option } from "./suggestion-options.support";

// The reply sheet as a route (ui.md 3.4, C132): the platform's half sheet over
// the conversation, whose strip stays above the composer; what the sheet holds,
// what picking does, what the system taking it away leaves, and that the chat
// stays muted while the sheet is over it. The data hooks are stand-ins: they
// are not what is tested.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
const resolved = (specifier: string) =>
  realpathSync(
    Bun.resolveSync(specifier, messenger("src/ui/components/Icon.tsx")),
  );

const CHAT_KEY = "c".repeat(64);
const connection = {
  network: "whatsapp",
  connectionId: "connection-1",
  generation: 1,
};
const chatRef = {
  network: "whatsapp",
  accountId: "me",
  conversationId: "conversation-1",
};
const linked = { ref: chatRef, account: { connection, accountId: "me" } };
const events = [
  message(1, { senderId: "wei", text: "Can someone pick up Ah Ma?" }),
  message(2, {
    senderId: "Daniel",
    text: "I'm near there, I can go",
    replyTo: { messageId: "message-1", partId: null },
  }),
];
const OPTIONS = ["I can pick her up, I'll leave at 10:30", "Which clinic ah?"];

const world = {
  view: { kind: "paid", groupId: "group-1" } as Record<string, unknown>,
  stores: {
    data: undefined as { drafts: unknown } | undefined,
    isError: false,
  },
  chat: null as Record<string, unknown> | null,
  suggestions: { view: { kind: "loading" } as Record<string, unknown> },
  retries: 0,
  focused: [] as (string | null)[],
  navigation: [] as string[],
  filled: [] as string[],
};
await mock.module(messenger("src/features/connections/api.ts"), () => ({
  useLinkedAccounts: () => ({ accounts: [linked.account], status: "ready" }),
}));
await mock.module(messenger("src/db/stores.ts"), () => ({
  useLocalStores: () => world.stores,
}));
await mock.module(
  messenger("src/features/groups/hooks/useGroupView.ts"),
  () => ({ useGroupView: () => world.view }),
);
await mock.module(messenger("src/features/push/api.ts"), () => ({
  useNotificationFocus: (chatKey: string | null) => {
    world.focused.push(chatKey);
  },
}));
await mock.module(messenger("src/features/conversation/api.ts"), () => ({
  useConversationTarget: () => world.chat,
  useTimeline: () => ({
    events,
    replies: indexReplies(events),
    senders: new Map(),
  }),
}));
await mock.module(messenger("src/features/suggestions/api.ts"), () => ({
  useSuggestionSlot: () => ({
    view: world.suggestions.view,
    retry: () => {
      world.retries += 1;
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
const router = {
  replace: () => undefined,
  push: (href: unknown) =>
    world.navigation.push(`push ${JSON.stringify(href)}`),
  back: () => world.navigation.push("back"),
};
await mock.module(resolved("expo-router"), () => ({
  Stack: {},
  useRouter: () => router,
  useLocalSearchParams: () => env.native.params,
}));

const ReplySheetScreen = await loadSource(
  "features/conversation/screens/ReplySheetScreen.tsx",
  "ReplySheetScreen",
);
const ReplyStrip = await loadSource(
  "features/conversation/components/ReplyStrip.tsx",
  "ReplyStrip",
);
const ComposerDock = await loadSource(
  "features/conversation/components/ComposerDock.tsx",
  "ComposerDock",
);
const sheetModule =
  (await import("../../../packages/client/messenger/src/features/conversation/reply-sheet")) as unknown as {
    replySheetActions: (
      chat: r<{ chatKey: string; network: string }>,
      router: r<{ push(href: unknown): void; back(): void }>,
    ) => {
      open: (target: unknown, refine?: boolean) => void;
      close: () => void;
      collapse: () => void;
      expand: () => void;
    };
    useSheetState: (chatKey: string) => SheetState;
    useLeaveSheetWhenGone: (chatKey: string | null) => void;
  };
const { REPLY_SHEET, replySheetRoute, halfSheetHeight } =
  await import("../../../packages/client/messenger/src/features/conversation/reply-sheet-route");
const useTray = (await loadSource(
  "features/conversation/reply-flow.ts",
  "useTray",
)) as unknown as (input: r<Record<string, unknown>>) => { inset: number };
const useReplyUi = (await loadSource(
  "features/conversation/reply-flow.ts",
  "useReplyUi",
)) as unknown as (input: r<Record<string, unknown>>) => unknown;

const target = {
  targetKey: "a".repeat(64),
  messageId: "message-1",
  sentAt: "2026-10-01T00:00:00.000Z",
  sequence: "1",
};
const route = { chatKey: CHAT_KEY, network: "whatsapp" } as const;
const actions = () => sheetModule.replySheetActions(route, router);

/** The sheet's state, read as a screen reads it. */
function stateOf(chatKey: string = CHAT_KEY): SheetState {
  const seen: { current: SheetState | null } = { current: null };
  const probe = () => {
    seen.current = sheetModule.useSheetState(chatKey);
    return null;
  };
  mount(probe as never, {});
  return seen.current!;
}

function reset(): void {
  actions().close();
  world.navigation.length = 0;
  world.focused.length = 0;
  world.filled.length = 0;
  world.retries = 0;
  world.view = { kind: "paid", groupId: "group-1" };
  world.chat = { chatKey: CHAT_KEY, connection, chat: linked };
  world.suggestions.view = {
    kind: "options",
    options: OPTIONS.map((value) => option(value)),
  };
  const drafts = {
    setText: (owner: string, chat: r<typeof chatRef>, value: string) => {
      world.filled.push(`${owner} ${chat.conversationId} ${value}`);
      return Promise.resolve();
    },
  };
  world.stores = { data: { drafts }, isError: false };
  env.native.params = { chatKey: CHAT_KEY, network: "whatsapp" };
  keyboard.state = { isVisible: false, height: 0 };
  useThemeKind("ios-glass");
}

/** The screen as it draws now, for the state the sheet is in. */
function screen() {
  return mount(ReplySheetScreen, {});
}

test("the route is the platform's half sheet: a grabber, no dim at the half detent, the half and the full height, and no bar of its own", () => {
  expect(REPLY_SHEET).toMatchObject({
    presentation: "formSheet",
    sheetAllowedDetents: [0.5, 1],
    // The half detent is index 0: undimmed, so the timeline behind it keeps its touches.
    sheetLargestUndimmedDetentIndex: 0,
    sheetGrabberVisible: true,
    headerShown: false,
    contentStyle: { backgroundColor: "transparent" },
  });
  expect(replySheetRoute(route)).toEqual({
    pathname: "/reply-sheet",
    params: { chatKey: CHAT_KEY, network: "whatsapp" },
  });
  expect(halfSheetHeight({ height: 800 })).toBe(400);
  expect(halfSheetHeight({ height: 801 })).toBe(401);
});

test("the layout registers the route with those options, and the keyboard provider wraps every route", () => {
  const layout = readFileSync(messenger("app/_layout.tsx"), "utf8");
  expect(layout).toContain(
    '<Stack.Screen name="reply-sheet" options={REPLY_SHEET} />',
  );
  expect(layout).toMatch(
    /<KeyboardProvider>\s*<Routes \/>\s*<\/KeyboardProvider>/u,
  );
  expect(readFileSync(messenger("app/reply-sheet.tsx"), "utf8")).toContain(
    "ReplySheetScreen as default",
  );
  // The conversation no longer brings a provider of its own.
  expect(
    readFileSync(
      messenger("src/features/conversation/screens/ConversationScreen.tsx"),
      "utf8",
    ),
  ).not.toContain("KeyboardProvider");
});

test("opening the sheet pushes its route once, and the strip's tap pushes it again after the sheet was put away", () => {
  reset();
  const sheet = actions();
  sheet.open(target);
  expect(world.navigation).toEqual([
    `push ${JSON.stringify(replySheetRoute(route))}`,
  ]);
  expect(stateOf()).toMatchObject({ target, expanded: true, refine: false });
  // Opening for the open message, or another, only changes what the sheet shows.
  sheet.open(target, true);
  sheet.open({ ...target, targetKey: "b".repeat(64), messageId: "message-2" });
  expect(world.navigation).toHaveLength(1);
  // Dragging the timeline puts the half sheet away: one step back, and the strip stays.
  sheet.collapse();
  sheet.collapse();
  expect(world.navigation.slice(1)).toEqual(["back"]);
  expect(stateOf()).toMatchObject({ expanded: false });
  expect(stateOf().target?.messageId).toBe("message-2");
  // The strip's tap opens it again.
  sheet.expand();
  expect(world.navigation.at(-1)).toBe(
    `push ${JSON.stringify(replySheetRoute(route))}`,
  );
  expect(stateOf().expanded).toBe(true);
  sheet.expand();
  expect(
    world.navigation.filter((step) => step.startsWith("push")),
  ).toHaveLength(2);
});

test("closing ends the strip and the sheet; with only the strip there is nothing to go back from, and an absent sheet is not gone back from", () => {
  reset();
  const sheet = actions();
  sheet.open(target);
  world.navigation.length = 0;
  sheet.close();
  expect(world.navigation).toEqual(["back"]);
  expect(stateOf()).toMatchObject({ target: null, expanded: false });
  // The strip alone: closing it navigates nowhere.
  sheet.open(target);
  sheet.collapse();
  world.navigation.length = 0;
  sheet.close();
  expect(world.navigation).toEqual([]);
  expect(stateOf().target).toBeNull();
  // Dragging a timeline with no sheet over it, or tapping an absent strip, does nothing.
  sheet.collapse();
  sheet.expand();
  expect(world.navigation).toEqual([]);
});

test("one chat's sheet is not another's", () => {
  reset();
  actions().open(target);
  expect(stateOf("d".repeat(64))).toMatchObject({ target: null });
  expect(stateOf()).toMatchObject({ target });
});

test("the system taking the sheet away (a drag down, Back) leaves the strip: the state follows and nothing navigates", () => {
  reset();
  actions().open(target);
  world.navigation.length = 0;
  const gone = mount(
    (() => {
      sheetModule.useLeaveSheetWhenGone(CHAT_KEY);
      return null;
    }) as never,
    {},
  );
  gone.flush();
  gone.unmount();
  expect(world.navigation).toEqual([]);
  expect(stateOf()).toMatchObject({ expanded: false });
  expect(stateOf().target?.messageId).toBe("message-1");
});

test("the sheet holds the real reply, the suggested replies and the refine row; a tapped suggestion fills the draft the composer shows, then the sheet goes back", () => {
  reset();
  actions().open(target);
  world.navigation.length = 0;
  const shown = screen();
  shown.flush();
  const words = text(shown.tree);
  expect(words).toContain("Daniel already replied");
  expect(words).toContain("Suggested replies");
  expect(words).toContain(OPTIONS[0] ?? "");
  expect(labelled(shown.tree, "Refine with a prompt")).toHaveLength(1);
  // A scroll view of the sheet's own: the route hosts it directly.
  expect(
    nodes(shown.tree, "ScrollView")[0]?.props.keyboardShouldPersistTaps,
  ).toBe("handled");
  expect(nodes(shown.tree, "RNHostView")).toHaveLength(0);
  call(labelled(shown.tree, OPTIONS[1]!)[0]!, "onPress");
  // The draft is the chat's, under the connection that owns it: where the composer reads it.
  expect(world.filled).toEqual([`connection-1 conversation-1 ${OPTIONS[1]}`]);
  expect(world.navigation).toEqual(["back"]);
  // Picking ends the sheet: the strip goes with it, and the reply stays in the composer.
  expect(stateOf()).toMatchObject({ target: null, expanded: false });
});

test("the sheet's content stays while the system sheet slides away after a pick", () => {
  reset();
  actions().open(target);
  const shown = screen();
  call(labelled(shown.tree, OPTIONS[0]!)[0]!, "onPress");
  shown.update({});
  expect(text(shown.tree)).toContain("Suggested replies");
});

test("the wand's row opens the refine prompt in the sheet", () => {
  reset();
  actions().open(target);
  const shown = screen();
  call(labelled(shown.tree, "Refine with a prompt")[0]!, "onPress");
  expect(stateOf()).toMatchObject({ refine: true, expanded: true });
  shown.update({});
  expect(nodes(shown.tree, "TextInput")[0]?.props.accessibilityLabel).toBe(
    "Refine prompt",
  );
});

test("while the refine prompt is typed with the keyboard up the sheet is the refine row alone", () => {
  reset();
  actions().open(target, true);
  keyboard.state = { isVisible: true, height: 336 };
  const shown = screen();
  expect(text(shown.tree)).not.toContain("Suggested replies");
  expect(nodes(shown.tree, "TextInput")).toHaveLength(1);
});

test("a wait that outlasted its budget says why in the sheet and offers Try again", () => {
  reset();
  actions().open(target);
  world.suggestions.view = {
    kind: "unavailable",
    text: "Suggestions are taking longer than expected. Try again",
    retry: true,
    stuck: "prepare",
  };
  const shown = screen();
  expect(text(shown.tree)).toContain("taking longer than expected");
  const retry = nodes(shown.tree, "Pressable").find(
    (node) => node.props.accessibilityLabel === "Try again",
  )!;
  call(retry, "onPress");
  expect(world.retries).toBe(1);
});

test("a memory a suggestion came from opens its sources over the sheet, and another owner's names its owner; several open a menu of them", () => {
  reset();
  actions().open(target);
  world.suggestions.view = {
    kind: "options",
    options: [
      option("Mine", [{ ownerId: "me", memoryId: "mem-1" }]),
      option("Theirs", [{ ownerId: "user-2", memoryId: "mem-2" }]),
      option(
        "Both",
        [
          { ownerId: "me", memoryId: "mem-3" },
          { ownerId: "user-2", memoryId: "mem-4" },
        ],
        2,
      ),
    ],
  };
  const shown = screen();
  world.navigation.length = 0;
  const chips = nodes(shown.tree, "Pressable").filter((node) =>
    String(node.props.accessibilityLabel).endsWith("Opens its sources"),
  );
  expect(chips).toHaveLength(2);
  call(chips[0]!, "onPress");
  call(chips[1]!, "onPress");
  expect(world.navigation).toEqual([
    `push ${JSON.stringify({ pathname: "/memories/sources", params: { memoryId: "mem-1" } })}`,
    `push ${JSON.stringify({ pathname: "/memories/sources", params: { memoryId: "mem-2", owner: "user-2" } })}`,
  ]);
  // The menu of the two memories: each item opens its own sources.
  world.navigation.length = 0;
  const [menu] = nodes(shown.tree, "SwiftMenu");
  const items = nodes(menu, "SwiftButton");
  expect(items.map((item) => item.props.label)).toEqual([
    "Memory 1",
    "Memory 2",
  ]);
  call(items[1]!, "onPress");
  expect(world.navigation).toEqual([
    `push ${JSON.stringify({ pathname: "/memories/sources", params: { memoryId: "mem-4", owner: "user-2" } })}`,
  ]);
});

test("a sheet that opens with nothing set goes back at once, and one for a chat that is not a Space's draws nothing", () => {
  reset();
  const empty = screen();
  empty.flush();
  expect(world.navigation).toEqual(["back"]);
  expect(text(empty.tree)).toBe("");
  reset();
  actions().open(target);
  world.view = { kind: "free" };
  const free = screen();
  expect(text(free.tree)).toBe("");
});

test("the sheet over chat X keeps X's notification focus, as the conversation below it does", () => {
  reset();
  actions().open(target);
  screen();
  expect(world.focused).toEqual([CHAT_KEY]);
  // Before the chat is known there is nothing to hold.
  world.chat = null;
  world.focused.length = 0;
  screen();
  expect(world.focused).toEqual([null]);
});

test("on iOS the sheet's screen is transparent for the system's glass, and on Android a surface", () => {
  reset();
  actions().open(target);
  const ios = screen();
  expect((ios.tree as Node).props.style).toMatchObject({
    flex: 1,
    backgroundColor: "transparent",
  });
  useThemeKind("android");
  const android = screen();
  expect((android.tree as Node).props.style).toMatchObject({
    flex: 1,
    backgroundColor: env.theme.tokens.popover,
  });
  useThemeKind("ios-glass");
});

// The strip.

function strip(over: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const sheet = {
    state: { target, expanded: false, refine: false },
    expand: () => calls.push("expand"),
  };
  world.suggestions.view = {
    kind: "options",
    options: OPTIONS.map((value) => option(value)),
  };
  const shown = mount(ReplyStrip, {
    sheet,
    scope: { groupId: "group-1", chatKey: CHAT_KEY, connection, chat: chatRef },
    original: {
      name: "Wei Jie",
      text: "Can someone pick up Ah Ma?",
      seed: "wei",
    },
    onClose: () => calls.push("close"),
    ...over,
  });
  return { calls, shown, sheet };
}

test("the strip is the message and the count of suggestions; tapping it opens the half sheet and its close button ends the reply", () => {
  reset();
  const { calls, shown } = strip();
  expect(text(shown.tree)).toContain("Wei Jie");
  call(
    labelled(shown.tree, "Show 2 reply suggestions for Wei Jie's message")[0]!,
    "onPress",
  );
  call(labelled(shown.tree, "Close reply suggestions")[0]!, "onPress");
  expect(calls).toEqual(["expand", "close"]);
});

test("a message older than the loaded pages is an earlier message in the strip, and no message has no strip", () => {
  reset();
  expect(text(strip({ original: null }).shown.tree)).toContain(
    "Earlier message",
  );
  const none = strip({
    sheet: { state: { target: null, expanded: false, refine: false } },
  });
  expect(none.shown.tree).toBeNull();
});

function composerStub() {
  return {
    network: "whatsapp",
    text: "",
    replyTo: null,
    state: { kind: "none" },
    accountNotice: null,
    canSend: false,
    sends: true,
    canReply: true,
    attachChoices: [],
    replyProblem: null,
    attachProblem: null,
    attachment: null,
    setText: () => undefined,
    attach: () => undefined,
    removeAttachment: () => undefined,
    send: () => undefined,
    retry: () => undefined,
    selectReply: () => undefined,
    cancelReply: () => undefined,
  };
}

test("the composer's dock puts the strip above the composer, in the same area and the same glass group, so the timeline pads for both", () => {
  reset();
  const base = {
    composer: composerStub(),
    reply: null,
    onRefine: null,
    bottom: 34,
    onHeight: () => undefined,
  };
  const marker = createElement("View", { testID: "strip" });
  const dock = (slot: unknown) =>
    mount(ComposerDock, { ...base, strip: slot }).tree as Node;
  const holds = (tree: unknown) =>
    nodes(tree, "View").some((node) => node.props.testID === "strip");
  const withStrip = dock(marker);
  // On iOS the strip is the first piece of the glass group above the composer's row, 8 pt from the next piece.
  const [group] = nodes(withStrip, "GlassContainer");
  expect(group?.props.style).toEqual({ gap: 8 });
  expect(holds(group)).toBe(true);
  expect(holds(withStrip)).toBe(true);
  const without = dock(null);
  expect(holds(without)).toBe(false);
  // With nothing above the row, no group is drawn: the container takes touches in its gaps.
  expect(nodes(without, "GlassContainer")).toHaveLength(0);
});

// The room the half sheet takes from the timeline.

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

const OPEN: SheetState = { target, expanded: true, refine: false };
const STRIP: SheetState = { target, expanded: false, refine: false };
const NONE: SheetState = { target: null, expanded: false, refine: false };

test("the open half sheet's room is half the screen with a gap, less what the composer area already takes, and the message is lifted above it", () => {
  useThemeKind("ios-glass");
  env.window.height = 800;
  // Half the screen is 400; with 8 above it the content ends 408 from the bottom, the composer's 100 of it already there.
  const half = trayRoom(OPEN, 100);
  expect(half.seen.current.inset).toBe(308);
  expect(half.revealed).toEqual(["1 408"]);
  // A composer area (the strip included) as tall as the sheet leaves nothing to add.
  expect(trayRoom(OPEN, 408).seen.current.inset).toBe(0);
  // The strip alone is part of the composer's area: it takes no room of its own and scrolls nothing.
  const alone = trayRoom(STRIP, 100);
  expect(alone.seen.current.inset).toBe(0);
  expect(alone.revealed).toEqual([]);
  const none = trayRoom(NONE, 100);
  expect(none.seen.current.inset).toBe(0);
  expect(none.revealed).toEqual([]);
});

// What opening the sheet does to the keyboard.

function replyUi() {
  const probe = () => {
    useReplyUi({
      chat: route,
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
    });
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  return shown;
}

test("opening the sheet puts away a keyboard left up from typing, but not the one the wand asks for", () => {
  reset();
  keyboard.dismissed = 0;
  const typing = replyUi();
  actions().open(target, false);
  typing.update({});
  typing.flush();
  expect(keyboard.dismissed).toBe(1);
  // The refine prompt asks for its own keyboard: the one that is up stays.
  reset();
  keyboard.dismissed = 0;
  const wand = replyUi();
  actions().open(target, true);
  wand.update({});
  wand.flush();
  expect(keyboard.dismissed).toBe(0);
  reset();
});
