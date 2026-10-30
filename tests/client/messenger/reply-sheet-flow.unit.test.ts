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
import {
  createElement,
  decorations,
  everyNode,
  modifierOf,
  modifiersOf,
  mount,
} from "./ui.support";
import { message } from "./read-model.support";
import { COMPOSER } from "../../../packages/client/messenger/src/ui/theme/composer";
import { SHEET_DRAWN_AFTER_MS } from "../../../packages/client/messenger/src/limits";
import { CONVERSATION } from "../../../packages/client/messenger/src/ui/theme/conversation";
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
    Bun.resolveSync(specifier, messenger("src/ui/primitives/Icon.tsx")),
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
  // The kit's focus hooks (an action area's snackbar lift, a selection bar's takeover): the screen under test is the one on top.
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
  // The navigator's themes (the kit's ShellStack): each says only whether it is dark.
  ThemeProvider: (props: r<{ children?: unknown }>) => props.children,
  DarkTheme: { dark: true },
  DefaultTheme: { dark: false },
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
  "ui/domain/conversation/Floating.tsx",
  "ComposerDock",
);
const ChatComposer = await loadSource(
  "features/conversation/components/ChatComposer.tsx",
  "ChatComposer",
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

const KitComposer = await loadSource(
  "ui/domain/conversation/Composer.tsx",
  "Composer",
);

/**
 * The strip (the sheet shrunk back) as iOS draws it: a glass shape in a host of its own above the composer's row
 * (UL-71-PUSH-5 N1), so it is mounted alone and `shown.tree` is that host's tree.
 */
function stripArea(state: SheetState, over: r<Record<string, unknown>> = {}) {
  const { shown, ...rest } = area(state, over);
  shown.unmount();
  const alone = mount(ReplyStrip, rest.props);
  alone.flush();
  return { ...rest, shown: { tree: alone.tree } };
}

/** The sheet's Ask field: SwiftUI's TextField (the sheet is drawn on iOS unless a test says otherwise). */
const askOf = (tree: unknown) => nodes(tree, "SwiftTextField")[0]!;

/** The line under the real reply, in the separator tone, which sets it apart from the suggestions. */
const dividers = (tree: unknown) =>
  nodes(tree, "View").filter(
    (node) =>
      styleOf(node).borderBottomWidth === 1 &&
      styleOf(node).borderBottomColor === env.theme.color.line.separator,
  );

const press = (tree: unknown, label: string) => {
  const found = labelled(tree, label)[0];
  if (found === undefined) throw new Error(`No ${label}`);
  call(found, "onPress");
};

test("the sheet, up, holds no copy of the message, which the timeline holds over it: a drag handle, three suggestions and the Ask field", async () => {
  reset();
  const { shown, shownKeys } = area(OPEN);
  const words = text(shown.tree);
  // The message is not copied into the sheet (DR-17, `fc25ec21`), and with no real reply there is no divider.
  expect(words).not.toContain("Can someone pick up Ah Ma?");
  expect(
    labelled(shown.tree, "Replying to Wei Jie: Can someone pick up Ah Ma?"),
  ).toHaveLength(0);
  expect(dividers(shown.tree)).toHaveLength(0);
  for (const value of OPTIONS) expect(words).toContain(value);
  // Once its layout has been still the sheet says so for its message (the settle: the first layout alone does not), and that it has gone when it goes.
  const [sheet] = nodes(shown.tree, "Animated.View");
  call(sheet!, "onLayout", { nativeEvent: { layout: { height: 300 } } });
  expect(shownKeys).toEqual([]);
  await Bun.sleep(SHEET_DRAWN_AFTER_MS + 40);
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
  // The handle is a small pill, wider than it is tall, inside the control that collapses the sheet.
  const [handle] = labelled(shown.tree, "Hide reply suggestions");
  const pill = nodes(handle, "View").find((node) => {
    const style = styleOf(node);
    return Number(style.width) > Number(style.height);
  });
  expect(pill).toBeDefined();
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
  expect(dividers(shown.tree)).toHaveLength(1);
});

test("a tap on the handle shrinks the sheet back", () => {
  reset();
  const { shown, calls } = area(OPEN);
  press(shown.tree, "Hide reply suggestions");
  // The sheet is drawn once more without its rows' own exits, and then told to go (UL-71-PUSH-6 N2).
  expect(calls).toEqual([]);
  shown.flush();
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
  shown.flush();
  expect(calls).toEqual(["collapse"]);
  // A flick goes the same way, and a drag the system cancelled does nothing.
  const flicked = area(OPEN);
  const [flick] = nodes(flicked.shown.tree, "GestureDetector");
  (
    (flick?.props.gesture as { config: Record<string, unknown> }).config
      .onDeactivate as (event: r<Record<string, unknown>>) => void
  )({ translationY: 60, velocityY: 1500, canceled: false });
  flicked.shown.flush();
  expect(flicked.calls).toEqual(["collapse"]);
  const cancelled = area(OPEN);
  const [system] = nodes(cancelled.shown.tree, "GestureDetector");
  (
    (system?.props.gesture as { config: Record<string, unknown> }).config
      .onDeactivate as (event: r<Record<string, unknown>>) => void
  )({ translationY: 400, velocityY: 0, canceled: true });
  cancelled.shown.flush();
  expect(cancelled.calls).toEqual([]);
});

test("a tapped suggestion fills the composer and shrinks the sheet back to its strip; nothing is sent", () => {
  reset();
  const { shown, calls } = area(OPEN);
  press(shown.tree, OPTIONS[2]!);
  shown.flush();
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

/** The dock with the composer in it, as the conversation puts them together. */
function dockProps(
  over: r<{
    asking?: boolean;
    strip?: unknown;
    dimmed?: boolean;
    bottom?: number;
  }> = {},
) {
  return {
    bottom: over.bottom ?? 34,
    onHeight: () => undefined,
    dimmed: over.dimmed ?? false,
    strip: over.strip ?? null,
    asking: over.asking === true,
    children: createElement(ChatComposer, {
      model: composerStub(),
      hideRow: over.asking === true,
    }),
  };
}

function dockOf(over: r<Parameters<typeof dockProps>[0]> = {}): Node {
  return mount(ComposerDock, dockProps(over)).tree as Node;
}

test("the dock is a native view that carries the name the screen gives it, so the iOS long-press menu keeps its card above it (AD5-11)", () => {
  reset();
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const named = mount(ComposerDock, {
      id: "composer-dock",
      bottom: 34,
      onHeight: () => undefined,
      dimmed: false,
      children: null,
    }).tree as Node;
    // iOS: the soft edge reaches above the glass, so the name is the glass's own box inside the dock, not the dock's (the menu's card would stop above the soft edge's room); Android: the dock.
    const dock = nodes(named, "View").find(
      (node) => node.props.nativeID === "composer-dock",
    );
    expect(dock).toBeDefined();
    expect(dock?.props.collapsable).toBe(false);
    expect(nodes(dockOf(), "View")[0]?.props.nativeID).toBeUndefined();
  }
});

test("the strip's slot is a child of the dock's full-height layer, as the field's box is: every ancestor of the strip spans it, so its accessibility node, its touch area and its pixels are one rectangle (UL-71 item 1)", () => {
  reset();
  const marker = createElement("View", { testID: "strip" });
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const tree = dockOf({ strip: marker });
    const layer = nodes(tree, "View")[0] as Node;
    // The layer: absolute from the screen's top to the dock's bottom, content at its end, no touch of its own.
    expect(styleOf(layer)).toMatchObject({
      position: "absolute",
      top: 0,
      justifyContent: "flex-end",
    });
    expect(layer.props.pointerEvents).toBe("box-none");
    // The slot holds the strip and none of the composer's fields; the strip is not absolute (its parent's bounds are the slot's).
    const slot = nodes(layer, "Animated.View").find(
      (node) =>
        styleOf(node).flex === 1 &&
        nodes(node, "View").some((inner) => inner.props.testID === "strip"),
    );
    expect(slot).toBeDefined();
    expect(nodes(slot as Node, "TextInput")).toHaveLength(0);
    expect(styleOf(slot as Node).position).toBeUndefined();
    expect(styleOf(slot as Node).zIndex).toBe(1);
    // The slot is the clip and it rides on the field's growth, so the clip ends at the row's top whatever the field's height (W4-SHEET-2).
    expect(styleOf(slot as Node).overflow).toBe("hidden");
    expect(styleOf(slot as Node)).toHaveProperty("top");
    // Nothing in the slot is placed outside its parent's box (the old slot was `bottom: 100%` of the composer's box).
    expect(
      nodes(slot as Node, "View").some(
        (node) => styleOf(node).bottom === "100%",
      ),
    ).toBe(false);
    // The dock without a reply has no slot.
    expect(
      nodes(dockOf(), "View").some((node) => styleOf(node).zIndex === 1),
    ).toBe(false);
  }
});

test("while the Ask field is in use the composer's row gives way, so only one field shows; the strip stays", () => {
  reset();
  const marker = createElement("View", { testID: "strip" });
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
    const asking = dockOf({ asking: true, strip: marker });
    expect(hidden(asking)).toHaveLength(1);
    expect(
      nodes(asking, "View").some((node) => node.props.testID === "strip"),
    ).toBe(true);
    // The row stays mounted, so its draft and its field keep their state.
    expect(nodes(asking, "TextInput").length).toBeGreaterThan(0);
    expect(hidden(dockOf({ strip: marker }))).toHaveLength(0);
  }
});

test("shrunk back, the sheet is its strip: the message and the count of suggestions; tapping it brings the sheet up and its close button ends the reply", () => {
  reset();
  const { shown, calls } = stripArea(STRIP);
  expect(text(shown.tree)).toContain("Wei Jie");
  expect(nodes(shown.tree, "SwiftTextField")).toHaveLength(0);
  press(shown.tree, "Show 3 reply suggestions for Wei Jie's message");
  press(shown.tree, "Cancel reply");
  expect(calls).toEqual(["expand", "end reply"]);
});

test("the strip names how many suggestions wait: several in the plural, one in the singular, and none without a count", () => {
  reset();
  const label = (options: readonly string[]) => {
    world.suggestions.view = {
      kind: "options",
      options: options.map((value) => option(value)),
    };
    const { shown } = stripArea(STRIP);
    return nodes(shown.tree, "Pressable")
      .map((node) => node.props.accessibilityLabel)
      .find((name) => String(name).startsWith("Show "));
  };
  expect(label(OPTIONS)).toBe("Show 3 reply suggestions for Wei Jie's message");
  expect(label(OPTIONS.slice(0, 1))).toBe(
    "Show 1 reply suggestion for Wei Jie's message",
  );
  // Suggestions still being read leave no count to give.
  world.suggestions.view = { kind: "loading" };
  const waiting = stripArea(STRIP);
  expect(
    labelled(
      waiting.shown.tree,
      "Show reply suggestions for Wei Jie's message",
    ),
  ).toHaveLength(1);
});

test("a reply with no sheet shows the same strip, saying what it answers, with nothing to expand: there is only ever one reply indicator", () => {
  reset();
  const { shown, calls } = stripArea(NONE);
  expect(labelled(shown.tree, "Replying to Wei Jie")).toHaveLength(1);
  expect(text(shown.tree)).not.toContain("Reply to");
  expect(
    labelled(shown.tree, "Show reply suggestions for Wei Jie's message"),
  ).toHaveLength(0);
  press(shown.tree, "Cancel reply");
  expect(calls).toEqual(["end reply"]);
  // A message older than the loaded pages is an earlier message; no reply at all draws nothing.
  expect(
    text(stripArea(NONE, { reply: { name: null, text: null } }).shown.tree),
  ).toContain("Earlier message");
  expect(stripArea(NONE, { reply: null }).shown.tree).toBeNull();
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

test("the composer's dock puts the reply area above the composer's field, in the same dock, so the composer stays in view", () => {
  reset();
  const marker = createElement("View", { testID: "strip" });
  const holds = (tree: unknown) =>
    nodes(tree, "View").some((node) => node.props.testID === "strip");
  const withStrip = dockOf({ strip: marker });
  expect(holds(withStrip)).toBe(true);
  // The strip stands in a slot above the composer's own content and out of its flow (UL-71 S2), so the dock's height is the row's: the
  // slot is the dock's layer's first child, ending at the composer's top, and the composer's field is not in it.
  const slot = nodes(withStrip, "Animated.View").find(
    (node) =>
      styleOf(node).flex === 1 &&
      nodes(node, "View").some((inner) => inner.props.testID === "strip"),
  );
  expect(slot).toBeDefined();
  expect(nodes(slot!, "TextInput")).toHaveLength(0);
  expect(nodes(withStrip, "TextInput")).toHaveLength(1);
  const without = dockOf();
  expect(holds(without)).toBe(false);
  expect(nodes(without, "TextInput")).toHaveLength(1);
});

test("on Android the composer sits on the page colour, which runs past the dock's sides and down to the screen's bottom, so the timeline scrolls behind it; iOS keeps its glass over the content", async () => {
  reset();
  const backdrop = (tree: unknown) =>
    nodes(tree, "Animated.View").find(
      (node) =>
        node.props.pointerEvents === "none" &&
        styleOf(node).position === "absolute",
    );
  useThemeKind("android");
  const android = backdrop(dockOf());
  expect(styleOf(android!)).toMatchObject({
    bottom: -34,
    backgroundColor: env.theme.color.surface.conversation.canvas,
  });
  // It reaches past the dock's own edges on both sides and above it.
  expect(Number(styleOf(android!).left)).toBeLessThan(0);
  expect(Number(styleOf(android!).right)).toBeLessThan(0);
  expect(Number(styleOf(android!).top)).toBeLessThan(0);
  // iOS keeps its glass over the content, over the conversation's bottom edge: the page's tone, whole from the top glass shape's top edge to the screen's bottom,
  // ramped only over the 24 pt above it (OWN-2), never an even fade across the dock.
  useThemeKind("ios-glass");
  const ios = backdrop(dockOf());
  expect(ios).toBeDefined();
  expect(styleOf(ios!)).toMatchObject({ bottom: -34, top: 0 });
  // With the module's blur (W4-EDGE-2) the edge is a blur of the system's material from the screen's bottom, near-opaque under the home
  // indicator and faded over the same 24 pt above the glass; the tone and ramp below are its fallback (a build without the view, Reduce Transparency).
  const [blur] = nodes(ios, "BarBlurView");
  expect(blur?.props).toMatchObject({
    from: "bottom",
    solid: 34,
    ramp: COMPOSER.ios.blurFade,
  });
  expect(styleOf(blur!)).toMatchObject({
    bottom: 0,
    top: COMPOSER.ios.softAbove - COMPOSER.ios.ramp,
  });
  expect(nodes(ios, "Svg")).toHaveLength(0);
  // Under Reduce Transparency the system's materials are solid, so the page's plain tone and ramp stand in.
  env.native.reduceTransparency = true;
  const reduced = mount(ComposerDock, dockProps());
  reduced.flush();
  await Promise.resolve();
  reduced.flush();
  env.native.reduceTransparency = false;
  const plain = backdrop(reduced.tree);
  expect(nodes(plain, "BarBlurView")).toHaveLength(0);
  const [ramp] = nodes(plain, "Svg");
  expect(ramp?.props.height).toBe(COMPOSER.ios.ramp);
  expect(styleOf(ramp!).top).toBe(COMPOSER.ios.softAbove - COMPOSER.ios.ramp);
  const solid = nodes(plain, "View").find(
    (node) => styleOf(node).top === COMPOSER.ios.softAbove,
  );
  expect(styleOf(solid!)).toMatchObject({
    bottom: 0,
    backgroundColor: env.theme.color.surface.conversation.canvas,
  });
});

test("while the sheet holds a message the dock's surroundings take the modal scrim, behind the sheet and the composer; with no hold there is none", () => {
  reset();
  const marker = createElement("View", { testID: "strip" });
  const scrim = (tree: unknown) =>
    nodes(tree, "Animated.View").filter(
      (node) =>
        node.props.pointerEvents === "none" &&
        styleOf(node).backgroundColor === env.theme.color.scrim.modal,
    );
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const held = dockOf({ dimmed: true, strip: marker });
    const [dim] = scrim(held);
    expect(scrim(held)).toHaveLength(1);
    // It takes no touches, spans the dock's width and bottom, and starts a screen's height above the dock's top: one dim over the whole page behind the sheet, the message it answers and the gaps between rows included (UL-71-BAND-1), drawn under the strip (the slot's z-index) and the field.
    expect(styleOf(dim!).position).toBe("absolute");
    expect(styleOf(dim!).top).toBe(-env.window.height);
    expect(Number(styleOf(dim!).left)).toBeLessThan(0);
    expect(Number(styleOf(dim!).right)).toBeLessThan(0);
    // The slot stands first in the dock's layer (it holds the room above the content) and is drawn over the dock's own layers by its z-index.
    const slot = nodes(held, "Animated.View").find(
      (node) =>
        styleOf(node).flex === 1 &&
        nodes(node, "View").some((inner) => inner.props.testID === "strip"),
    )!;
    expect(Number(styleOf(slot).zIndex)).toBeGreaterThan(
      Number(styleOf(dim!).zIndex ?? 0),
    );
    expect(scrim(dockOf({ strip: marker }))).toHaveLength(0);
    // iOS: the page's ramp over the 24 pt above the glass is clear while the scrim is up, so no ramp lies lit over the dim above the sheet
    // (UL-71-BAND-1); it is drawn at rest. It stays mounted either way, so it goes and comes in the same update as the scrim (no frame
    // of it over the dim). The tone below the glass stays either way.
    const ramp = (tree: unknown) =>
      nodes(tree, "Svg").map((node) => styleOf(node).opacity);
    // At rest iOS draws the blur instead of the ramp; while the sheet is up the ramp stands in, clear, and the blur is gone in the same update.
    expect(ramp(held)).toEqual(kind === "ios-glass" ? [0] : []);
    expect(nodes(held, "BarBlurView")).toHaveLength(0);
    const rest = dockOf({ strip: marker });
    expect(ramp(rest)).toEqual([]);
    expect(nodes(rest, "BarBlurView")).toHaveLength(
      kind === "ios-glass" ? 1 : 0,
    );
  }
});

test("on iOS the dock sits in the scroll edge container, so the timeline fades out under the composer; Android has its opaque page band instead (AD1-26)", () => {
  reset();
  const marker = createElement("View", { testID: "strip" });
  useThemeKind("ios-glass");
  const ios = dockOf({ strip: marker });
  const [edge] = nodes(ios, "ScrollEdgeView");
  expect(edge).toBeDefined();
  // The edge is a layer of its own behind the dock's content, reaching up by the room of the strip or sheet (one animated top), so the
  // dock's height never contains it.
  expect(styleOf(edge!).flex).toBe(1);
  // The dock's content stands a margin below the layer's top, so the soft edge covers the glass and a margin above it (OWN-2).
  const content = nodes(ios, "View").find(
    (node) =>
      styleOf(node).paddingTop === COMPOSER.ios.softAbove &&
      nodes(node, "TextInput").length > 0,
  );
  expect(content).toBeDefined();
  useThemeKind("android");
  expect(nodes(dockOf({ strip: marker }), "ScrollEdgeView")).toHaveLength(0);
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

test("the sheet draws on the modal base surface on both platforms, with the sheet's corners, no glass and no shadow or elevation; Android keeps the kit's drag handle", () => {
  reset();
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    const { shown } = area(OPEN);
    expect(nodes(shown.tree, "GlassView")).toHaveLength(0);
    const surfaces = nodes(shown.tree, "View").filter(
      (node) =>
        styleOf(node).backgroundColor === env.theme.color.surface.modal.base,
    );
    expect(surfaces).toHaveLength(1);
    // No shadow and no elevation anywhere in the sheet (R-9: the scrim around the held message is the only lift).
    expect(decorations(shown.tree)).toEqual([]);
    for (const node of nodes(shown.tree, "View"))
      expect(styleOf(node).elevation).toBeUndefined();
    // The sheet's frame is bounded by its room, with the sheet's corners clipping its surface.
    const frame = nodes(shown.tree, "View").find(
      (node) =>
        styleOf(node).maxHeight === 420 && styleOf(node).overflow === "hidden",
    );
    expect(frame).toBeDefined();
    expect(styleOf(frame!).borderRadius).toBe(env.theme.radius.sheet);
    const handle = labelled(shown.tree, "Hide reply suggestions")[0]!;
    expect(handle.props.accessibilityRole).toBe("button");
    call(handle, "onPress");
  }
  // The handle on Android is the kit's own drag handle, not the iOS grabber drawn by the sheet.
  useThemeKind("android");
  const { shown } = area(OPEN);
  const handle = labelled(shown.tree, "Hide reply suggestions")[0]!;
  expect(styleOf(handle).height).toBeUndefined();
  useThemeKind("ios-glass");
});

test("the sheet's dim comes on over the menu's fade, not in one frame: one dim from the menu to the sheet (W4-SHEET-4)", () => {
  reset();
  useThemeKind("ios-glass");
  env.native.reduceMotion = false;
  const held = mount(ComposerDock, dockProps({ dimmed: true }));
  held.flush();
  const dim = nodes(held.tree, "Animated.View").find(
    (node) =>
      node.props.pointerEvents === "none" &&
      styleOf(node).backgroundColor === env.theme.color.scrim.modal,
  )!;
  // Drawn at nothing and brought on, so the page's dim is the menu's own (fading off) and this one together.
  expect(styleOf(dim).opacity).toBe(0);
  // It tells the menu from the frame it is first drawn in, on the UI thread (the rig runs no reactions, so the source says so): the commit that mounts
  // the sheet delays its start by a few frames, and the menu's dim, kept up since Reply, leaves as this one comes on.
  const floating = readFileSync(
    messenger("src/ui/domain/conversation/Floating.tsx"),
    "utf8",
  );
  expect(floating).toContain("() => shown.get() > 0.02");
  expect(floating).toContain("scheduleOnRN(fadeMenuDim)");
});
