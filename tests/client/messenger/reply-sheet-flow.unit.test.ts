import { expect, mock, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { SheetState } from "../../../packages/client/messenger/src/features/conversation/reply-sheet";
import {
  call,
  env,
  labelled,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { keyboard } from "./native-conversation.support";
import { createElement, modifierOf, mount } from "./ui.support";
import { message } from "./read-model.support";
import { option } from "./suggestion-options.support";

// The reply sheet through the conversation's floating area (C137): it takes
// over from the inline group above the composer, holds the attached message,
// a divider, three suggestions and the Ask field, and shrinks back into its
// strip (the one reply indicator) by a drag, a tap on its handle or message,
// Back, or a long scroll of the timeline. The data hooks are stand-ins: they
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
const OPTIONS = [
  "I can pick her up, I'll leave at 10:30",
  "Can't make 11, can someone else go?",
  "Which clinic ah?",
];

const world = {
  suggestions: { view: { kind: "loading" } as Record<string, unknown> },
  ask: {
    state: { answer: null, status: "idle", reason: null } as Record<
      string,
      unknown
    >,
  },
  asked: [] as string[],
  navigation: [] as string[],
};
await mock.module(messenger("src/features/suggestions/api.ts"), () => ({
  useSuggestionSlot: () => ({
    view: world.suggestions.view,
    retry: () => world.asked.push("retry"),
  }),
  useRefinement: (_drafts: unknown, owner: string) => ({
    state: world.ask.state,
    ask: (input: r<{ instruction: string }>) =>
      world.asked.push(`ask ${owner} ${input.instruction}`),
    now: (input: r<{ instruction: string }>) =>
      world.asked.push(`now ${input.instruction}`),
    clear: () => world.asked.push("clear"),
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
  // A screen in the middle of its stack (FirstRunPage asks).
  useNavigation: () => ({
    getState: () => ({ index: 1 }),
    canGoBack: () => true,
  }),
}));

const ReplyStrip = await loadSource(
  "features/conversation/components/ReplyStrip.tsx",
  "ReplyStrip",
);
const ComposerDock = await loadSource(
  "features/conversation/components/ComposerDock.tsx",
  "ComposerDock",
);
const sheetModule =
  await import("../../../packages/client/messenger/src/features/conversation/reply-sheet");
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
const scope = {
  groupId: "group-1",
  chatKey: CHAT_KEY,
  connection,
  chat: chatRef,
};
const OPEN: SheetState = { target, expanded: true, ask: false };
const STRIP: SheetState = { target, expanded: false, ask: false };
const NONE: SheetState = { target: null, expanded: false, ask: false };

function reset(): void {
  sheetModule.replySheetActions(CHAT_KEY).close();
  world.navigation.length = 0;
  world.asked.length = 0;
  world.ask.state = { answer: null, status: "idle", reason: null };
  world.suggestions.view = {
    kind: "options",
    options: OPTIONS.map((value) => option(value)),
  };
  keyboard.state = { isVisible: false, height: 0 };
  env.native.back.length = 0;
  useThemeKind("ios-glass");
}

/** The reply area above the composer, for a sheet in `state`. */
function area(state: SheetState, over: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const asking: boolean[] = [];
  const shownKeys: (string | null)[] = [];
  const props = {
    sheet: {
      state,
      open: () => calls.push("open"),
      close: () => calls.push("close"),
      collapse: () => calls.push("collapse"),
      expand: () => calls.push("expand"),
    },
    scope,
    original: {
      name: "Wei Jie",
      seed: "wei",
      text: "Can someone pick up Ah Ma?",
    },
    replied: null,
    reply: { name: "Wei Jie", text: "Can someone pick up Ah Ma?" },
    drafts: {},
    maxHeight: 420,
    onFill: (value: string) => calls.push(`fill ${value}`),
    onClose: () => calls.push("end reply"),
    onAsking: (now: boolean) => asking.push(now),
    onSheetShown: (key: string | null) => shownKeys.push(key),
    ...over,
  };
  const shown = mount(ReplyStrip, props);
  shown.flush();
  return { calls, asking, shownKeys, shown, props };
}

/** The sheet's Ask field: SwiftUI's TextField (the sheet is drawn on iOS unless a test says otherwise). */
const askOf = (tree: unknown) => nodes(tree, "SwiftTextField")[0]!;

const press = (tree: unknown, label: string) => {
  const found = labelled(tree, label)[0];
  if (found === undefined) throw new Error(`No ${label}`);
  call(found, "onPress");
};

test("the sheet, up, holds no copy of the message, which the timeline holds over it: a drag handle, three suggestions and the Ask field", () => {
  reset();
  const { shown, shownKeys } = area(OPEN);
  const words = text(shown.tree);
  // The message is not copied into the sheet (DR-17, `fc25ec21`), and with no real reply there is no divider.
  expect(words).not.toContain("Can someone pick up Ah Ma?");
  expect(
    labelled(shown.tree, "Replying to Wei Jie: Can someone pick up Ah Ma?"),
  ).toHaveLength(0);
  expect(
    nodes(shown.tree, "View").filter((node) => styleOf(node).height === 1),
  ).toHaveLength(0);
  for (const value of OPTIONS) expect(words).toContain(value);
  // Laid out, the sheet says so for its message, and that it has gone when it goes.
  const [sheet] = nodes(shown.tree, "Animated.View");
  call(sheet!, "onLayout");
  expect(shownKeys).toEqual([target.targetKey]);
  shown.unmount();
  expect(shownKeys).toEqual([target.targetKey, null]);
  const ask = askOf(shown.tree);
  expect(ask.props).toMatchObject({ placeholder: "Ask…" });
  expect(modifierOf(ask, "accessibilityLabel").label).toBe("Ask for a reply");
  expect(modifierOf(ask, "accessibilityIdentifier").identifier).toBe(
    "reply-ask",
  );
  // No Refine button, no "Suggested replies" caption.
  expect(words).not.toContain("Refine");
  expect(words).not.toContain("Suggested");
  expect(labelled(shown.tree, "Hide reply suggestions")).toHaveLength(1);
  // The handle is Material's 32 by 4.
  expect(
    nodes(shown.tree, "View").some((node) => {
      const style = node.props.style as { width?: number; height?: number };
      return style?.width === 32 && style.height === 4;
    }),
  ).toBe(true);
  // Its suggestions scroll inside it when they need more than the room it has.
  expect(nodes(shown.tree, "ScrollView")).toHaveLength(1);
});

test("the real reply comes first in the sheet, as the inline group showed it", () => {
  reset();
  const { shown } = area(OPEN, {
    replied: { name: "Daniel", text: "I'm near there, I can go" },
  });
  const words = text(shown.tree);
  expect(words.indexOf("Daniel already replied")).toBeLessThan(
    words.indexOf(OPTIONS[0]!),
  );
  expect(words).toContain("I'm near there, I can go");
  // A divider under the real reply, before the suggestions.
  expect(
    nodes(shown.tree, "View").filter((node) => styleOf(node).height === 1),
  ).toHaveLength(1);
});

test("a tap on the handle shrinks the sheet back", () => {
  reset();
  const { shown, calls } = area(OPEN);
  press(shown.tree, "Hide reply suggestions");
  expect(calls).toEqual(["collapse"]);
});

test("a drag down of about 300 points, or a flick, shrinks the sheet back; a shorter drag springs back", () => {
  reset();
  const { shown, calls } = area(OPEN);
  const [detector] = nodes(shown.tree, "GestureDetector");
  const pan = (detector?.props.gesture as { config: Record<string, unknown> })
    .config;
  // It takes a drag down, and leaves a sideways one alone.
  expect(pan).toMatchObject({ activeOffsetY: 8, failOffsetX: [-24, 24] });
  const release = (translationY: number, velocityY: number, canceled = false) =>
    (pan.onDeactivate as (event: r<Record<string, unknown>>) => void)({
      translationY,
      velocityY,
      canceled,
    });
  release(120, 200);
  expect(calls).toEqual([]);
  release(300, 0);
  expect(calls).toEqual(["collapse"]);
  release(60, 1500);
  expect(calls).toEqual(["collapse", "collapse"]);
  // A drag the system cancelled does nothing.
  release(400, 0, true);
  expect(calls).toEqual(["collapse", "collapse"]);
});

test("a tapped suggestion fills the composer and shrinks the sheet back to its strip; nothing is sent", () => {
  reset();
  const { shown, calls } = area(OPEN);
  press(shown.tree, OPTIONS[2]!);
  expect(calls).toEqual([`fill ${OPTIONS[2]}`, "collapse"]);
});

test("typing in Ask asks as the person types, and the return key asks at once; the answer leads the three suggestions", () => {
  reset();
  const first = area(OPEN);
  call(askOf(first.shown.tree), "onTextChange", "say I'll be late");
  first.shown.update(first.props);
  expect(world.asked).toContain("ask connection-1 say I'll be late");
  // The field keeps what was typed itself: the app's echo is not written back.
  expect(
    (askOf(first.shown.tree).props.text as { writes: string[] }).writes,
  ).toEqual([]);
  (
    modifierOf(askOf(first.shown.tree), "onSubmit").eventListener as () => void
  )();
  expect(world.asked.at(-1)).toBe("now say I'll be late");
  world.ask.state = {
    answer: "Running 15 min late, sorry!",
    status: "idle",
    reason: null,
  };
  const answered = area(OPEN);
  const rows = labelled(answered.shown.tree, "Reply suggestions")[0]!;
  expect(
    nodes(rows, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Running 15 min late, sorry!", OPTIONS[0], OPTIONS[1]]);
});

test("while an ask is out the field says so, and a failed ask says why under it", () => {
  reset();
  world.ask.state = { answer: null, status: "asking", reason: null };
  expect(labelled(area(OPEN).shown.tree, "Asking…")).toHaveLength(1);
  world.ask.state = {
    answer: null,
    status: "failed",
    reason: "This phone is still syncing. Try again",
  };
  expect(text(area(OPEN).shown.tree)).toContain(
    "This phone is still syncing. Try again",
  );
});

test("the wand opens the sheet on its Ask field, which takes the keyboard", () => {
  reset();
  const wand = area({ target, expanded: true, ask: true });
  expect(askOf(wand.shown.tree).props.autoFocus).toBe(true);
  expect(askOf(area(OPEN).shown.tree).props.autoFocus).toBe(false);
});

test("the ask is cleared when the sheet goes", () => {
  reset();
  const { shown } = area(OPEN);
  expect(world.asked).toEqual(["clear"]);
  shown.unmount();
  expect(world.asked).toEqual(["clear", "clear"]);
});

test("the sheet says the Ask field is in use while it has the keyboard or holds text, and not once the sheet goes", () => {
  reset();
  const { shown, asking: calls, props } = area(OPEN);
  expect(calls).toEqual([false]);
  call(askOf(shown.tree), "onFocusChange", true);
  shown.update(props);
  shown.flush();
  call(askOf(shown.tree), "onTextChange", "warmer");
  call(askOf(shown.tree), "onFocusChange", false);
  shown.update(props);
  shown.flush();
  // Still in use while it holds text with the keyboard gone; cleared, it is not.
  expect(calls).toEqual([false, true]);
  call(askOf(shown.tree), "onTextChange", "");
  shown.update(props);
  shown.flush();
  expect(calls.at(-1)).toBe(false);
  shown.unmount();
  expect(calls.at(-1)).toBe(false);
});

test("while the Ask field is in use the composer's row gives way, so only one field shows; the strip stays", () => {
  reset();
  const marker = createElement("View", { testID: "strip" });
  const dock = (asking: boolean) =>
    mount(ComposerDock, {
      composer: composerStub(),
      onRefine: null,
      bottom: 34,
      onHeight: () => undefined,
      strip: marker,
      asking,
    }).tree as Node;
  // The view that hides the row: it holds the composer's own field.
  const hidden = (tree: unknown) =>
    nodes(tree, "View").filter(
      (node) =>
        styleOf(node).display === "none" &&
        nodes(node, "TextInput").some(
          (input) => input.props.accessibilityLabel === "Message",
        ),
    );
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const asking = dock(true);
    expect(hidden(asking)).toHaveLength(1);
    expect(
      nodes(asking, "View").some((node) => node.props.testID === "strip"),
    ).toBe(true);
    expect(hidden(dock(false))).toHaveLength(0);
  }
});

test("shrunk back, the sheet is its strip: the message and the count of suggestions; tapping it brings the sheet up and its close button ends the reply", () => {
  reset();
  const { shown, calls } = area(STRIP);
  expect(text(shown.tree)).toContain("Wei Jie");
  expect(nodes(shown.tree, "SwiftTextField")).toHaveLength(0);
  press(shown.tree, "Show 3 reply suggestions for Wei Jie's message");
  press(shown.tree, "Cancel reply");
  expect(calls).toEqual(["expand", "end reply"]);
});

test("a reply with no sheet shows the same strip, saying what it answers, with nothing to expand: there is only ever one reply indicator", () => {
  reset();
  const { shown, calls } = area(NONE);
  expect(labelled(shown.tree, "Replying to Wei Jie")).toHaveLength(1);
  expect(text(shown.tree)).not.toContain("Reply to");
  expect(
    labelled(shown.tree, "Show reply suggestions for Wei Jie's message"),
  ).toHaveLength(0);
  press(shown.tree, "Cancel reply");
  expect(calls).toEqual(["end reply"]);
  // A message older than the loaded pages is an earlier message; no reply at all draws nothing.
  expect(
    text(area(NONE, { reply: { name: null, text: null } }).shown.tree),
  ).toContain("Earlier message");
  expect(area(NONE, { reply: null }).shown.tree).toBeNull();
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
    sendReply: () => undefined,
  };
}

test("the composer's dock puts the reply area above the composer, in the same glass group, so the composer stays in view", () => {
  reset();
  const base = {
    composer: composerStub(),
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
  const [group] = nodes(withStrip, "GlassContainer");
  expect(group?.props.style).toEqual({ gap: 8 });
  expect(holds(group)).toBe(true);
  // The composer's own field is still there, below it.
  expect(nodes(withStrip, "TextInput").length).toBeGreaterThan(0);
  const without = dock(null);
  expect(holds(without)).toBe(false);
  expect(nodes(without, "GlassContainer")).toHaveLength(0);
});

test("on Android the composer sits on the page colour, which runs to the screen's edges and bottom, so the timeline scrolls behind it; iOS keeps its glass over the content", () => {
  reset();
  const props = {
    composer: composerStub(),
    onRefine: null,
    strip: null,
    bottom: 34,
    onHeight: () => undefined,
  };
  const backdrop = (tree: unknown) =>
    nodes(tree, "View").find(
      (node) =>
        node.props.pointerEvents === "none" &&
        styleOf(node).position === "absolute",
    );
  useThemeKind("android");
  const androidTree = mount(ComposerDock, props).tree;
  const android = backdrop(androidTree);
  // The field's caret and handles are the accent, not the system's hue (C135).
  expect(nodes(androidTree, "TextInput")[0]?.props).toMatchObject({
    cursorColor: env.theme.tokens.primary,
    selectionHandleColor: env.theme.tokens.primary,
  });
  expect(styleOf(android!)).toMatchObject({
    left: -12,
    right: -12,
    top: -8,
    bottom: -34,
    backgroundColor: env.theme.tokens.backgroundList,
  });
  useThemeKind("ios-glass");
  const iosTree = mount(ComposerDock, props).tree;
  expect(backdrop(iosTree)).toBeUndefined();
  expect(nodes(iosTree, "TextInput")[0]?.props.selectionColor).toBe(
    env.theme.tokens.primary,
  );
});

test("the root layout has no reply sheet route: the sheet is part of the conversation", () => {
  const layout = readFileSync(messenger("app/_layout.tsx"), "utf8");
  expect(layout).not.toContain("reply-sheet");
});

// How the conversation drives the sheet.

type Handlers = Record<string, ((event?: unknown) => void) | undefined>;

function replyUi(scrolls: string[] = []) {
  const seen: { handlers: Handlers } = { handlers: {} };
  const probe = () => {
    const ui = useReplyUi({
      chatKey: CHAT_KEY,
      composer: { replyTo: null, canReply: true, selectReply: () => undefined },
      events: [message(1)],
      replyable: new Map(),
      scope: null,
      scroll: {
        onScrollBeginDrag: () => scrolls.push("begin"),
        onScrollEndDrag: () => scrolls.push("end"),
        onMomentumScrollBegin: () => scrolls.push("glide"),
        onMomentumScrollEnd: () => scrolls.push("stop"),
      },
    }) as { handlers: Handlers };
    seen.handlers = ui.handlers;
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  return { shown, seen };
}

function stateNow(): SheetState {
  const seen: { current: SheetState | null } = { current: null };
  const probe = () => {
    seen.current = sheetModule.useReplySheet(CHAT_KEY).state;
    return null;
  };
  mount(probe as never, {});
  return seen.current!;
}

test("opening the sheet puts away a keyboard left up from typing, but not the one the wand asks for", () => {
  reset();
  keyboard.dismissed = 0;
  const typing = replyUi();
  sheetModule.replySheetActions(CHAT_KEY).open(target, false);
  typing.shown.update({});
  typing.shown.flush();
  expect(keyboard.dismissed).toBe(1);
  reset();
  keyboard.dismissed = 0;
  const wand = replyUi();
  sheetModule.replySheetActions(CHAT_KEY).open(target, true);
  wand.shown.update({});
  wand.shown.flush();
  expect(keyboard.dismissed).toBe(0);
  reset();
});

test("Android's Back shrinks the sheet back while it is up, and is left alone otherwise", () => {
  reset();
  const ui = replyUi();
  expect(env.native.back).toHaveLength(0);
  sheetModule.replySheetActions(CHAT_KEY).open(target);
  ui.shown.update({});
  ui.shown.flush();
  expect(env.native.back).toHaveLength(1);
  expect(env.native.back[0]!()).toBe(true);
  expect(stateNow()).toMatchObject({ expanded: false, target });
  ui.shown.update({});
  ui.shown.flush();
  expect(env.native.back).toHaveLength(0);
  reset();
});

test("a scroll of the timeline of about 300 points shrinks the sheet back; a shorter one leaves it up", () => {
  reset();
  const scrolls: string[] = [];
  const ui = replyUi(scrolls);
  sheetModule.replySheetActions(CHAT_KEY).open(target);
  const at = (y: number) => ({ nativeEvent: { contentOffset: { y } } });
  const { handlers } = ui.seen;
  handlers.onScrollBeginDrag?.(at(1000));
  handlers.onScrollEndDrag?.(at(880));
  expect(stateNow().expanded).toBe(true);
  // The glide after the drag counts from where the drag began.
  handlers.onMomentumScrollBegin?.();
  handlers.onMomentumScrollEnd?.(at(700));
  expect(stateNow().expanded).toBe(false);
  // The timeline's own handlers still run.
  expect(scrolls).toEqual(["begin", "end", "glide", "stop"]);
  reset();
});

test("on Android the sheet is an M3 standard bottom sheet: surfaceContainerLow, the extra large corners, its level 1 shadow, and the kit's drag handle", () => {
  reset();
  useThemeKind("android");
  const { shown } = area(OPEN);
  expect(nodes(shown.tree, "GlassView")).toHaveLength(0);
  const surface = nodes(shown.tree, "View").find(
    (node) => styleOf(node).backgroundColor === env.theme.tokens.popover,
  );
  expect(styleOf(surface!)).toMatchObject({
    maxHeight: 420,
    borderRadius: 28,
    overflow: "hidden",
    elevation: 1,
  });
  // The handle is M3's: a 32 by 4 dp pill in onSurfaceVariant in a 48 dp area, and a tap on it collapses the sheet.
  const handle = labelled(shown.tree, "Hide reply suggestions")[0]!;
  const [area48, pill] = nodes(handle, "View");
  expect(styleOf(area48!)).toMatchObject({ height: 48 });
  expect(styleOf(pill!)).toMatchObject({
    width: 32,
    height: 4,
    backgroundColor: env.theme.tokens.mutedForeground,
  });
  useThemeKind("ios-glass");
});
