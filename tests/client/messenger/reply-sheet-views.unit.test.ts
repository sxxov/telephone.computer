import { expect, test } from "bun:test";
import {
  refineBusy,
  refineStatus,
} from "../../../packages/client/messenger/src/features/suggestions/refine-status";
import { slotStatusText } from "../../../packages/client/messenger/src/features/suggestions/slot";
import { sheetMessage } from "../../../packages/client/messenger/src/features/conversation/replied";
import { indexReplies } from "../../../packages/client/messenger/src/features/conversation/replies";
import {
  call,
  draw,
  env,
  glyphs,
  labelled,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import {
  createElement,
  decorations,
  modifierOf,
  modifiersOf,
  mount,
  pressedStyle,
  render,
} from "./ui.support";
import { onAndroid, onIos } from "./native-conversation.support";
import { message } from "./read-model.support";
import { option } from "./suggestion-options.support";

const ReplySheetContent = await loadSource(
  "features/conversation/components/ReplySheetContent.tsx",
  "ReplySheetContent",
);
const CollapsedStrip = await loadSource(
  "features/conversation/components/CollapsedStrip.tsx",
  "CollapsedStrip",
);
const RefineRowView = await loadSource(
  "features/suggestions/components/RefineRowView.tsx",
  "RefineRowView",
);

// The reply sheet's content, the collapsed strip and the refine row (ui.md 3.4).

const OPTIONS = [
  "I can pick her up, I'll leave at 10:30",
  "Can't make 11, can someone else go? I can do 12:30",
  "Which clinic ah? Send me the location",
];
const SUGGESTED = OPTIONS.map((text) => option(text));

function content(overrides: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(ReplySheetContent, {
    replied: null,
    view: { kind: "options", options: SUGGESTED },
    refine: createElement("View", { testID: "refine-row" }),
    compact: false,
    onPick: (value: string) => calls.push(`pick ${value}`),
    onOpenSource: (source: r<{ memoryId: string; ownerId: string }>) =>
      calls.push(`source ${source.ownerId} ${source.memoryId}`),
    onRetry: () => calls.push("retry"),
    ...overrides,
  });
  return { tree, calls };
}

test("the sheet lists the suggested replies on filled rows, not glass, and tapping one fills the composer and nothing else", () => {
  const { tree, calls } = content();
  expect(text(tree)).toContain("Suggested replies");
  expect(glyphs(tree)).toContain("memory");
  const rows = OPTIONS.map((option) => labelled(tree, option)[0]!);
  for (const [index, option] of OPTIONS.entries()) {
    expect(rows[index]?.props).toMatchObject({
      accessibilityRole: "button",
      accessibilityHint: "Puts this reply in the message field",
    });
    expect(glyphs(rows[index])).toEqual(["insert"]);
    // A full touch target, highlighted while pressed.
    expect(styleOf(rows[index]!).minHeight).toBe(44);
    expect(pressedStyle(rows[index]!)).toMatchObject({
      backgroundColor: env.theme.tokens.pressed,
    });
    call(rows[index]!, "onPress");
    expect(calls.at(-1)).toBe(`pick ${option}`);
  }
  expect(calls).toHaveLength(3);
  // The sheet is the system's glass: its rows are fills with the card's radius, and nothing draws a shadow or a border.
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  const fills = nodes(tree, "View").filter(
    (node) => styleOf(node).backgroundColor === env.theme.colors.fill,
  );
  expect(fills).toHaveLength(3);
  for (const fill of fills)
    expect(styleOf(fill)).toMatchObject({
      borderRadius: 18,
      overflow: "hidden",
    });
  expect(decorations(tree)).toEqual([]);
});

test("an option that came from memories says how many; one memory opens its sources, several list their memories in a menu, and a count with none known is only a count", () => {
  const view = {
    kind: "options",
    options: [
      option("Counted", [], 3),
      option("One", [{ ownerId: "user-2", memoryId: "mem-7" }]),
      option(
        "Several",
        [
          { ownerId: "user-2", memoryId: "mem-1" },
          { ownerId: "me", memoryId: "mem-2" },
        ],
        2,
      ),
      option("None"),
    ],
  };
  const { tree, calls } = content({ view });
  const words = text(tree);
  expect(words).toContain("From 3 memories");
  expect(words).toContain("From 1 memory");
  // An option with no memories draws no caption.
  expect(words).not.toContain("From 0");
  // A count with no memory known is only a count.
  expect(labelled(tree, "From 3 memories. Opens its sources")).toHaveLength(0);
  const single = labelled(tree, "From 1 memory. Opens its sources");
  expect(single).toHaveLength(1);
  call(single[0]!, "onPress");
  expect(calls).toEqual(["source user-2 mem-7"]);
  // Several memories are listed in the system's menu, and each item opens its own sources.
  const [menu] = nodes(tree, "SwiftMenu");
  expect(modifierOf(menu!, "accessibilityLabel").label).toBe(
    "From 2 memories. Lists its memories",
  );
  expect(text(render(menu!.props.label))).toBe("From 2 memories");
  const items = nodes(menu, "SwiftButton");
  expect(items.map((item) => item.props.label)).toEqual([
    "Memory 1",
    "Memory 2",
  ]);
  expect(items.map((item) => item.props.systemImage)).toEqual([
    "sparkles",
    "sparkles",
  ]);
  call(items[1]!, "onPress");
  expect(calls.at(-1)).toBe("source me mem-2");
});

test("the sources chip is the tint chip with the Memory symbol; the one that opens sources is a full touch target with press feedback, and the menu's chip is as high", () => {
  const view = {
    kind: "options",
    options: [
      option("Counted", [], 3),
      option("One", [{ ownerId: "user-2", memoryId: "mem-7" }]),
      option(
        "Several",
        [
          { ownerId: "user-2", memoryId: "mem-1" },
          { ownerId: "me", memoryId: "mem-2" },
        ],
        2,
      ),
    ],
  };
  const { tree } = content({ view });
  const chips = nodes(tree, "View").filter(
    (node) =>
      node.props.accessibilityRole === "text" &&
      styleOf(node).backgroundColor === env.theme.colors.tintContainer,
  );
  expect(chips.map((chip) => chip.props.accessibilityLabel)).toEqual([
    "From 3 memories",
    "From 1 memory",
  ]);
  for (const chip of chips) {
    expect(styleOf(chip)).toMatchObject({ minHeight: 24, borderRadius: 12 });
    expect(glyphs(chip)).toEqual(["memory"]);
  }
  // The chip that only counts is no button, and takes no touches of its own.
  expect(labelled(tree, "From 3 memories. Opens its sources")).toHaveLength(0);
  const open = labelled(tree, "From 1 memory. Opens its sources")[0]!;
  expect(open.props.accessibilityRole).toBe("button");
  expect(styleOf(open)).toMatchObject({ minWidth: 44, minHeight: 44 });
  expect(pressedStyle(open)).toMatchObject({ opacity: 0.6 });
  // The menu's chip is drawn in SwiftUI, in the tint capsule, a full touch target high; the system dims it while pressed.
  const [menu] = nodes(tree, "SwiftMenu");
  const label = render(menu!.props.label);
  const frames = nodes(label, "HStack").flatMap((stack) =>
    modifiersOf(stack).filter((modifier) => modifier.$type === "frame"),
  );
  expect(frames).toEqual([{ $type: "frame", minWidth: 44, minHeight: 44 }]);
  expect(
    nodes(label, "HStack").some((stack) =>
      modifiersOf(stack).some(
        (modifier) =>
          modifier.$type === "background" &&
          modifier.style === env.theme.tokens.accent,
      ),
    ),
  ).toBe(true);
  expect(nodes(label, "SwiftImage")[0]?.props.systemName).toBe("sparkles");
  // Android: 48 dp, and a ripple, on the chip a Material menu drops from.
  onAndroid();
  useThemeKind("android");
  const android = draw(ReplySheetContent, {
    replied: null,
    view,
    refine: createElement("View", {}),
    compact: false,
    onPick: () => undefined,
    onOpenSource: () => undefined,
    onRetry: () => undefined,
  });
  const ripple = labelled(android, "From 1 memory. Opens its sources")[0]!;
  expect(styleOf(ripple)).toMatchObject({ minWidth: 48, minHeight: 48 });
  expect(ripple.props.android_ripple).toBeDefined();
  const trigger = labelled(android, "From 2 memories. Lists its memories")[0]!;
  expect(styleOf(trigger)).toMatchObject({ minWidth: 48, minHeight: 48 });
  expect(trigger.props.android_ripple).toBeDefined();
  onIos();
});

test("on Android several memories drop a Material menu from the chip, each item opening its sources and closing the menu", () => {
  onAndroid();
  useThemeKind("android");
  const calls: string[] = [];
  const view = {
    kind: "options",
    options: [
      option(
        "Several",
        [
          { ownerId: "user-2", memoryId: "mem-1" },
          { ownerId: "me", memoryId: "mem-2" },
        ],
        2,
      ),
    ],
  };
  const props = {
    replied: null,
    view,
    refine: createElement("View", {}),
    compact: false,
    onPick: () => undefined,
    onOpenSource: (source: r<{ memoryId: string; ownerId: string }>) =>
      calls.push(`source ${source.ownerId} ${source.memoryId}`),
    onRetry: () => undefined,
  };
  const shown = mount(ReplySheetContent, props);
  expect(nodes(shown.tree, "ComposeDropdownMenu")[0]?.props.expanded).toBe(
    false,
  );
  call(
    labelled(shown.tree, "From 2 memories. Lists its memories")[0]!,
    "onPress",
  );
  shown.update(props);
  const [menu] = nodes(shown.tree, "ComposeDropdownMenu");
  expect(menu?.props.expanded).toBe(true);
  const items = nodes(menu, "ComposeMenuItem");
  expect(items.map((item) => text(item))).toEqual(["Memory 1", "Memory 2"]);
  call(items[0]!, "onClick");
  expect(calls).toEqual(["source user-2 mem-1"]);
  shown.update(props);
  expect(nodes(shown.tree, "ComposeDropdownMenu")[0]?.props.expanded).toBe(
    false,
  );
  onIos();
});

test('a real reply comes first, as "<Name> already replied" with its quote, before the suggestions', () => {
  const { tree } = content({
    replied: { name: "Daniel", text: "I'm near there, I can go" },
  });
  const words = text(tree);
  expect(words.indexOf("Daniel already replied")).toBeGreaterThanOrEqual(0);
  expect(words.indexOf("Daniel already replied")).toBeLessThan(
    words.indexOf("Suggested replies"),
  );
  expect(words).toContain("I'm near there, I can go");
  expect(glyphs(tree)[0]).toBe("reply");
  // Without a real reply there is no such row.
  expect(text(content().tree)).not.toContain("already replied");
});

test("suggestions that are not there yet say so in place of the rows, with Try again where trying again can help", () => {
  const loading = content({ view: { kind: "loading" } });
  expect(text(loading.tree)).toContain("Reading suggestions…");
  expect(nodes(loading.tree, "Pressable")).toHaveLength(0);
  const failed = content({
    view: {
      kind: "unavailable",
      text: "Suggestions could not be prepared. Try again",
      retry: true,
    },
  });
  const retry = nodes(failed.tree, "Pressable")[0]!;
  expect(retry.props.accessibilityLabel).toBe("Try again");
  call(retry, "onPress");
  expect(failed.calls).toEqual(["retry"]);
  const final = content({
    view: { kind: "unavailable", text: "Not shared.", retry: false },
  });
  expect(nodes(final.tree, "Pressable")).toHaveLength(0);
  // A kind a newer API added draws nothing, and nothing is wrong.
  expect(text(content({ view: { kind: "neutral" } }).tree)).not.toContain(
    "Suggested replies",
  );
});

test("a wait that outlasted its budget says why in a filled row and offers the system's text button to ask again", () => {
  const slow = content({
    view: {
      kind: "unavailable",
      text: "Suggestions are taking longer than expected. Try again",
      retry: true,
      stuck: "prepare",
    },
  });
  expect(text(slow.tree)).toContain(
    "Suggestions are taking longer than expected. Try again",
  );
  expect(nodes(slow.tree, "GlassView")).toHaveLength(0);
  expect(
    nodes(slow.tree, "View").some(
      (node) => styleOf(node).backgroundColor === env.theme.colors.fill,
    ),
  ).toBe(true);
  // Asking again is the platform's text button (SwiftUI's borderless on iOS), with its own press feedback.
  const retry = nodes(slow.tree, "Pressable").find(
    (node) => node.props.accessibilityLabel === "Try again",
  )!;
  expect(modifierOf(retry.props.native as Node, "buttonStyle").style).toBe(
    "borderless",
  );
  call(retry, "onPress");
  expect(slow.calls).toEqual(["retry"]);
  // The words that stand for the waits are the shared ones.
  expect(text(content({ view: { kind: "generating" } }).tree)).toContain(
    "Preparing suggestions…",
  );
  expect(text(content({ view: { kind: "loading" } }).tree)).toContain(
    "Reading suggestions…",
  );
});

test("while the refine prompt is typed with the keyboard up the sheet is the refine row alone, in the same place", () => {
  const full = content();
  const compact = content({
    compact: true,
    replied: { name: "Daniel", text: "x" },
  });
  expect(text(compact.tree)).not.toContain("Suggested replies");
  expect(text(compact.tree)).not.toContain("already replied");
  const refineHolder = (tree: unknown) =>
    nodes(tree, "View").find(
      (node) =>
        (node.props.children as Node | undefined)?.props?.testID ===
        "refine-row",
    )!;
  expect(refineHolder(compact.tree)).toBeDefined();
  expect(refineHolder(full.tree)).toBeDefined();
  expect(styleOf(refineHolder(compact.tree)).marginTop).toBe(0);
  expect(styleOf(refineHolder(full.tree)).marginTop).toBe(8);
});

const strip = (overrides: r<Record<string, unknown>> = {}) => {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(CollapsedStrip, {
    name: "Wei Jie",
    text: "Can someone pick up Ah Ma from the clinic at 11?",
    count: 3,
    onExpand: () => calls.push("expand"),
    onClose: () => calls.push("close"),
    ...overrides,
  });
  return { tree, calls };
};

test("the strip shows the reply arrow, the message, the suggestion count and a chevron up; tapping it opens the half sheet and its close button ends the reply", () => {
  const { tree, calls } = strip();
  const button = labelled(
    tree,
    "Show 3 reply suggestions for Wei Jie's message",
  )[0]!;
  expect(button.props.accessibilityRole).toBe("button");
  expect(glyphs(tree)).toEqual(["reply", "memory", "up", "close"]);
  const words = text(tree);
  expect(words).toContain("Wei Jie");
  expect(words).toContain("Can someone pick up Ah Ma from the clinic at 11?");
  // The count capsule holds the sparkle and the number only.
  expect(words.endsWith("3")).toBe(true);
  call(button, "onPress");
  const close = labelled(tree, "Close reply suggestions")[0]!;
  call(close, "onPress");
  expect(calls).toEqual(["expand", "close"]);
  expect(decorations(tree)).toEqual([]);
});

test("the strip clones the message up to two lines, with the sender's name in the secondary label", () => {
  const { tree } = strip();
  const clone = nodes(tree, "Text").find(
    (node) => node.props.numberOfLines === 2,
  )!;
  expect(clone).toBeDefined();
  const name = nodes(clone, "Text").find((node) => text(node) === "Wei Jie")!;
  expect(styleOf(name)).toMatchObject({
    color: env.theme.colors.labelSecondary,
    fontWeight: "600",
  });
});

test("the strip is an ordinary row, never a sheet: a floating control with the card's radius, with full touch targets and press feedback", () => {
  const { tree } = strip();
  // A floating control like the reply bar: one glass row, nothing drawn as a sheet.
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  expect(styleOf(nodes(tree, "GlassView")[0]!).borderTopLeftRadius).toBe(18);
  expect(nodes(tree, "ScrollView")).toHaveLength(0);
  const button = labelled(
    tree,
    "Show 3 reply suggestions for Wei Jie's message",
  )[0]!;
  expect(styleOf(button).minHeight).toBe(56);
  expect(pressedStyle(button)).toMatchObject({
    backgroundColor: env.theme.tokens.pressed,
  });
  const close = labelled(tree, "Close reply suggestions")[0]!;
  expect(styleOf(close)).toMatchObject({ width: 44, height: 44 });
  expect(pressedStyle(close)).toMatchObject({ opacity: 0.6 });
});

test("a strip with no count draws no capsule, and one suggestion reads in the singular", () => {
  const none = strip({ count: 0 });
  expect(glyphs(none.tree)).toEqual(["reply", "up", "close"]);
  expect(
    labelled(none.tree, "Show reply suggestions for Wei Jie's message"),
  ).toHaveLength(1);
  expect(
    labelled(
      strip({ count: 1 }).tree,
      "Show 1 reply suggestion for Wei Jie's message",
    ),
  ).toHaveLength(1);
});

function refine(overrides: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(RefineRowView, {
    open: false,
    instruction: "",
    busy: false,
    status: null,
    onOpen: () => calls.push("open"),
    onInstruction: (value: string) => calls.push(`type ${value}`),
    onRefine: () => calls.push("refine"),
    ...overrides,
  });
  return { tree, calls };
}

test('the refine row is the wand and "Refine with a prompt…"; tapping it opens the prompt', () => {
  const { tree, calls } = refine();
  const button = nodes(tree, "Pressable")[0]!;
  expect(button.props.accessibilityLabel).toBe("Refine with a prompt");
  expect(text(button)).toBe("Refine with a prompt…");
  expect(glyphs(button)).toEqual(["wand"]);
  expect(nodes(tree, "TextInput")).toHaveLength(0);
  call(button, "onPress");
  expect(calls).toEqual(["open"]);
});

test("the refine row is a filled row, a full touch target high, highlighted while pressed, with no glass", () => {
  const closed = refine();
  const button = nodes(closed.tree, "Pressable")[0]!;
  expect(styleOf(button).minHeight).toBe(44);
  expect(pressedStyle(button)).toMatchObject({
    backgroundColor: env.theme.tokens.pressed,
  });
  const open = refine({ open: true });
  for (const tree of [closed.tree, open.tree]) {
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(
      nodes(tree, "View").some(
        (node) =>
          styleOf(node).backgroundColor === env.theme.colors.fill &&
          styleOf(node).borderRadius === 18,
      ),
    ).toBe(true);
  }
  // The prompt's row keeps the touch height too.
  expect(
    nodes(open.tree, "View").some((node) => styleOf(node).minHeight === 44),
  ).toBe(true);
});

test("open, the row is a prompt field with a Refine button that asks through the existing refine request", () => {
  const { tree, calls } = refine({
    open: true,
    instruction: "say I'll be late",
  });
  const [input] = nodes(tree, "TextInput");
  expect(input?.props).toMatchObject({
    accessibilityLabel: "Refine prompt",
    placeholder: "e.g. say I'll be 15 min late",
    value: "say I'll be late",
    autoFocus: true,
  });
  expect(input?.props.maxLength).toBeGreaterThan(0);
  call(input!, "onChangeText", "say I'll be 15 min late");
  call(input!, "onSubmitEditing");
  const button = nodes(tree, "Pressable").find(
    (item) => item.props.accessibilityLabel === "Refine",
  )!;
  call(button, "onPress");
  expect(calls).toEqual(["type say I'll be 15 min late", "refine", "refine"]);
  // Refine is the filled (prominent) button in the tint.
  expect(modifierOf(button.props.native as Node, "buttonStyle").style).toBe(
    "borderedProminent",
  );
});

test("while a refinement is answered the Refine button is disabled, and how it went is told under the row", () => {
  const { tree } = refine({
    open: true,
    busy: true,
    status: "Refining your draft…",
  });
  const button = nodes(tree, "Pressable").find(
    (item) => item.props.accessibilityLabel === "Refine",
  )!;
  expect(button.props.disabled).toBe(true);
  expect(text(tree)).toContain("Refining your draft…");
  expect(
    nodes(tree, "View").some(
      (node) => node.props.accessibilityLiveRegion === "polite",
    ),
  ).toBe(true);
  expect(
    nodes(refine({ open: true }).tree, "View").some(
      (node) => node.props.accessibilityLiveRegion === "polite",
    ),
  ).toBe(false);
});

test("the wand's words: asking and running are refining, a stale or failed one says why", () => {
  expect(refineStatus({ kind: "idle" })).toBeNull();
  expect(refineStatus({ kind: "asking" })).toBe("Refining your draft…");
  expect(refineStatus({ kind: "running" })).toBe("Refining your draft…");
  expect(refineStatus({ kind: "filled" })).toBe(
    "Your draft was refined. Check it before sending.",
  );
  expect(refineStatus({ kind: "stale" })).toBe(
    "Your draft changed, so the refinement was not used.",
  );
  expect(
    refineStatus({
      kind: "failed",
      reason: "Write a draft or say what to write.",
    }),
  ).toBe("Write a draft or say what to write.");
  expect(refineBusy({ kind: "asking" })).toBe(true);
  expect(refineBusy({ kind: "running" })).toBe(true);
  for (const kind of ["idle", "filled", "stale"] as const)
    expect(refineBusy({ kind })).toBe(false);
});

test("the suggestion states' words are shared by the card and the sheet", () => {
  expect(slotStatusText({ kind: "loading" })).toBe("Reading suggestions…");
  expect(slotStatusText({ kind: "generating" })).toBe("Preparing suggestions…");
  expect(slotStatusText({ kind: "note", text: "No reply needed." })).toBe(
    "No reply needed.",
  );
  expect(slotStatusText({ kind: "options", options: [option("a")] })).toBe("");
  expect(slotStatusText({ kind: "neutral" })).toBe("");
});

test("the sheet's message and its real reply come from the loaded messages; an older message has neither", () => {
  const own = "me";
  const events = [
    message(1, { senderId: "wei", text: "Can someone pick up Ah Ma?" }),
    message(2, {
      senderId: "daniel",
      text: "I'm near there, I can go",
      replyTo: { messageId: "message-1", partId: null },
    }),
  ];
  const chat = {
    events,
    replies: indexReplies(events),
    ownId: own,
    senders: new Map(),
  };
  const found = sheetMessage("message-1", chat);
  expect(found.original).toMatchObject({
    seed: "wei",
    text: "Can someone pick up Ah Ma?",
  });
  expect(found.replied).toMatchObject({ text: "I'm near there, I can go" });
  // The user's own message is "You".
  expect(
    sheetMessage("message-3", {
      ...chat,
      events: [...events, message(3, { senderId: own })],
    }).original?.name,
  ).toBe("You");
  expect(sheetMessage("message-9", chat)).toEqual({
    original: null,
    replied: null,
  });
});
