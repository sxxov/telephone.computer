import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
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
import { warmRoles } from "./ui-glyph.support";
import { onAndroid, onIos } from "./native-conversation.support";
import { message } from "./read-model.support";
import { option } from "./suggestion-options.support";
import { COMPOSER } from "../../../packages/client/messenger/src/ui/theme/composer";

const SheetOptions = await loadSource(
  "features/conversation/components/SheetOptions.tsx",
  "SheetOptions",
);
const AskField = await loadSource(
  "ui/domain/conversation/AskField.tsx",
  "AskField",
);
const ReplyStrip = await loadSource(
  "ui/domain/conversation/ReplyStrip.tsx",
  "ReplyStrip",
);
const Composer = await loadSource(
  "ui/domain/conversation/Composer.tsx",
  "Composer",
);

// The reply sheet's suggestions, its Ask field and its strip (C137).

const OPTIONS = [
  "I can pick her up, I'll leave at 10:30",
  "Can't make 11, can someone else go? I can do 12:30",
  "Which clinic ah? Send me the location",
];
const SUGGESTED = OPTIONS.map((text) => option(text));

function content(overrides: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(SheetOptions, {
    answer: null,
    view: { kind: "options", options: SUGGESTED },
    onPick: (value: string) => calls.push(`pick ${value}`),
    onOpenSource: (source: r<{ memoryId: string; ownerId: string }>) =>
      calls.push(`source ${source.ownerId} ${source.memoryId}`),
    onRetry: () => calls.push("retry"),
    ...overrides,
  });
  return { tree, calls };
}

/** The native buttons a tree draws on iOS, whose accessibility label is exactly this. */
function chipButtons(tree: unknown, label: string): Node[] {
  return nodes(tree, "SwiftButton").filter((node) =>
    modifiersOf(node).some(
      (modifier) =>
        modifier.$type === "accessibilityLabel" && modifier.label === label,
    ),
  );
}

test("the sheet lists the suggested replies on rows raised on the modal surface, and tapping one fills the composer and nothing else", () => {
  const { tree, calls } = content();
  // No caption over them (C137).
  expect(text(tree)).not.toContain("Suggested");
  const rows = OPTIONS.map((option) => labelled(tree, option)[0]!);
  for (const [index, option] of OPTIONS.entries()) {
    expect(rows[index]?.props).toMatchObject({
      accessibilityRole: "button",
      accessibilityHint: "Puts this reply in the message field",
    });
    // The glyph at the row's end says it goes into the field.
    expect(glyphs(rows[index])).toEqual(["insert"]);
    // A full touch target, highlighted while pressed.
    expect(styleOf(rows[index]!).minHeight).toBeGreaterThanOrEqual(44);
    expect(pressedStyle(rows[index]!)).toMatchObject({
      backgroundColor: env.theme.color.state.pressed,
    });
    call(rows[index]!, "onPress");
    expect(calls.at(-1)).toBe(`pick ${option}`);
  }
  expect(calls).toHaveLength(3);
  // Each row is a fill raised on the sheet's modal surface (lighter than it); nothing is glass, and nothing draws a shadow or a border.
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  const fills = nodes(tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor ===
      env.theme.color.surface.conversation.reply,
  );
  expect(fills).toHaveLength(3);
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
  expect(chipButtons(tree, "From 3 memories. Opens its sources")).toHaveLength(
    0,
  );
  const single = chipButtons(tree, "From 1 memory. Opens its sources");
  expect(single).toHaveLength(1);
  call(single[0]!, "onPress");
  expect(calls).toEqual(["source user-2 mem-7"]);
  // Several memories are listed in the system's menu, and each item opens its own sources.
  const [menu] = nodes(tree, "SwiftMenu");
  expect(modifierOf(menu!, "accessibilityLabel").label).toBe(
    "From 2 memories. Lists its memories",
  );
  // Its trigger is the kit's flat capsule with the words and the Memory symbol (AD1-1).
  expect(menu!.props.label).toMatchObject({
    props: { spec: { label: "From 2 memories", icon: "memory" } },
  });
  const items = nodes(menu, "SwiftButton");
  expect(items.map((item) => item.props.label)).toEqual([
    "Memory 1",
    "Memory 2",
  ]);
  expect(items.map((item) => item.props.systemImage)).toEqual([
    "cloud",
    "cloud",
  ]);
  call(items[1]!, "onPress");
  expect(calls.at(-1)).toBe("source me mem-2");
});

test("the memories line is a chip with the Memory symbol: a fact when it only counts, a button when it opens the sources, and a menu when it lists them, each a full touch target", async () => {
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
  // The chip that only counts is a fact: read out with its words, with the Memory symbol, and no button.
  const [counted] = labelled(tree, "From 3 memories");
  expect(counted?.props.accessible).toBe(true);
  expect(glyphs(counted)).toEqual(["memory"]);
  expect(text(counted)).toBe("From 3 memories");
  expect(nodes(counted, "Pressable")).toHaveLength(0);
  // The one that opens sources is the system's button, a full touch target high, with the Memory symbol.
  const [open] = chipButtons(tree, "From 1 memory. Opens its sources");
  expect(modifierOf(open!, "frame")).toMatchObject({
    minWidth: 44,
    minHeight: 44,
  });
  expect(nodes(open, "SwiftImage")[0]?.props.systemName).toBe("cloud");
  expect(text(open)).toBe("From 1 memory");
  // The menu's trigger, with the same symbol.
  const [menu] = nodes(tree, "SwiftMenu");
  expect(menu?.props.label).toMatchObject({
    props: { spec: { label: "From 2 memories", icon: "memory" } },
  });
  // Android: the fact is the same label, the chip that opens sources the small tonal button in a 48 dp area, and the menu is the Material module's.
  onAndroid();
  useThemeKind("android");
  await warmRoles(["memory", "check"], env.theme.color.text.primary);
  const android = draw(SheetOptions, {
    answer: null,
    view,
    onPick: () => undefined,
    onOpenSource: () => undefined,
    onRetry: () => undefined,
  });
  expect(labelled(android, "From 3 memories")).toHaveLength(1);
  // A small action is the kit's one small action, the small tonal button (AD0-5), in its 48 dp host.
  const opener = nodes(android, "ButtonView").find(
    (node) => node.props.description === "From 1 memory. Opens its sources",
  );
  expect(opener?.props).toMatchObject({
    label: "From 1 memory",
    variant: "tonal",
    size: "xsmall",
  });
  expect(
    nodes(android, "ComposeHost").some((host) =>
      (host.props.style as unknown[]).some(
        (style) =>
          (style as { minHeight?: number } | undefined)?.minHeight === 48,
      ),
    ),
  ).toBe(true);
  expect(nodes(android, "MenuButtonView")).toHaveLength(1);
  onIos();
});

test("on Android several memories list in Material's menu from the chip, each item opening its sources", async () => {
  onAndroid();
  useThemeKind("android");
  await warmRoles(["memory", "check"], env.theme.color.text.primary);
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
  const tree = draw(SheetOptions, {
    answer: null,
    view,
    onPick: () => undefined,
    onOpenSource: (source: r<{ memoryId: string; ownerId: string }>) =>
      calls.push(`source ${source.ownerId} ${source.memoryId}`),
    onRetry: () => undefined,
  });
  const [menu] = nodes(tree, "MenuButtonView");
  // The module's menu is named for a screen reader by the chip's words and what it holds.
  expect(menu?.props.description).toBe("From 2 memories. Lists its memories");
  const items = menu!.props.items as { key: string; label: string }[];
  expect(items.map((item) => item.label)).toEqual(["Memory 1", "Memory 2"]);
  // The module closes the menu itself; the app only hears which item was chosen.
  const choose = menu!.props.onItemChosen as (event: unknown) => void;
  choose({ nativeEvent: { key: items[0]!.key } });
  choose({ nativeEvent: { key: items[1]!.key } });
  expect(calls).toEqual(["source user-2 mem-1", "source me mem-2"]);
  onIos();
});

/** The retry the sheet offers, as the platform draws it: the kit's button, SwiftUI's on iOS and Material's on Android. */
function retryButton(tree: unknown): { press: () => void } | undefined {
  const swift = chipButtons(tree, "Try again")[0];
  if (swift !== undefined) return { press: () => call(swift, "onPress") };
  const material = nodes(tree, "ButtonView").find(
    (node) => node.props.label === "Try again",
  );
  if (material === undefined) return undefined;
  return { press: () => call(material, "onButtonPress") };
}

/** The sheet's rows of the reply step, whichever they hold: words or placeholders. */
const rowBoxes = (tree: unknown) =>
  nodes(tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor ===
      env.theme.color.surface.conversation.reply,
  );

test("suggestions that are not there yet are three placeholder rows at their final size, never a line of words that the rows then replace (OWN-6); a state that ended says so in place of the rows, with Try again where trying again can help", () => {
  for (const view of [{ kind: "loading" }, { kind: "generating" }] as const) {
    const waiting = content({ view });
    expect(text(waiting.tree)).not.toContain("suggestions…");
    expect(rowBoxes(waiting.tree)).toHaveLength(3);
    // One line of words in each placeholder row, so the row is the one-line row's height and the sheet does not shrink when the suggestions land (UL-71-OWN6-part8-1, R2).
    expect(
      nodes(waiting.tree, "View").filter(
        (node) => styleOf(node).width === "70%",
      ),
    ).toHaveLength(3);
    expect(nodes(waiting.tree, "Pressable")).toHaveLength(0);
    expect(retryButton(waiting.tree)).toBeUndefined();
  }
  const failed = content({
    view: {
      kind: "unavailable",
      text: "Suggestions could not be prepared. Try again",
      retry: true,
    },
  });
  retryButton(failed.tree)!.press();
  expect(failed.calls).toEqual(["retry"]);
  const final = content({
    view: { kind: "unavailable", text: "Not shared.", retry: false },
  });
  expect(text(final.tree)).toContain("Not shared.");
  expect(retryButton(final.tree)).toBeUndefined();
  expect(nodes(final.tree, "Pressable")).toHaveLength(0);
  // A kind a newer API added draws nothing, and nothing is wrong.
  expect(text(content({ view: { kind: "neutral" } }).tree)).not.toContain(
    "Suggested replies",
  );
});

test("an answer to Ask with the Space's options still loading is one row of three: the other two are placeholders at their final size (R2)", () => {
  for (const view of [{ kind: "loading" }, { kind: "generating" }] as const) {
    const tree = content({ answer: "Asked", view }).tree;
    expect(rowBoxes(tree)).toHaveLength(3);
    const rows = nodes(tree, "Pressable");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.props.accessibilityLabel).toBe("Asked");
  }
});

test("while an ask is out the answer's own slot, the first row, is a placeholder and the Space's options keep their places under it; the answer then takes its row in place (R3)", () => {
  useThemeKind("ios-glass");
  const asking = content({ asking: true, answer: "Old answer" }).tree;
  expect(rowBoxes(asking)).toHaveLength(3);
  // The old answer is gone, the first row waits, and the options the answer will not push out stay where they will be.
  expect(
    nodes(asking, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual([OPTIONS[0], OPTIONS[1]]);
  expect(labelled(asking, "Asking…")).toHaveLength(1);
  const answered = content({ answer: "New answer" }).tree;
  expect(
    nodes(answered, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["New answer", OPTIONS[0], OPTIONS[1]]);
  // The same rows, so the arrival is a cross-fade in the first one.
  expect(rowBoxes(answered)).toHaveLength(3);
});

test("a wait that outlasted its budget says why in a row on the modal surface and offers the kit's button to ask again, on both platforms", () => {
  const view = {
    kind: "unavailable",
    text: "Suggestions are taking longer than expected. Try again",
    retry: true,
    stuck: "prepare",
  };
  const slow = content({ view });
  expect(text(slow.tree)).toContain(
    "Suggestions are taking longer than expected. Try again",
  );
  expect(nodes(slow.tree, "GlassView")).toHaveLength(0);
  expect(
    nodes(slow.tree, "View").some(
      (node) =>
        styleOf(node).backgroundColor ===
        env.theme.color.surface.conversation.reply,
    ),
  ).toBe(true);
  // The words are announced when they appear.
  expect(
    nodes(slow.tree, "View").some(
      (node) => node.props.accessibilityLiveRegion === "polite",
    ),
  ).toBe(true);
  retryButton(slow.tree)!.press();
  expect(slow.calls).toEqual(["retry"]);
  // Android asks again with Material's own text button.
  onAndroid();
  useThemeKind("android");
  const calls: string[] = [];
  const android = draw(SheetOptions, {
    answer: null,
    view,
    onPick: () => undefined,
    onOpenSource: () => undefined,
    onRetry: () => calls.push("retry"),
  });
  const material = nodes(android, "ButtonView")[0]!;
  expect(material.props).toMatchObject({ label: "Try again", variant: "text" });
  retryButton(android)!.press();
  expect(calls).toEqual(["retry"]);
  onIos();
});

/** What the feature gives the strip: the sender, the message, how many suggestions wait, and what a press does. */
const stripProps = (overrides: r<Record<string, unknown>> = {}) => {
  const calls: string[] = [];
  return {
    calls,
    props: {
      name: "Wei Jie",
      text: "Can someone pick up Ah Ma from the clinic at 11?",
      count: 3,
      expand: {
        onPress: () => calls.push("expand"),
        label: "Show 3 reply suggestions for Wei Jie's message",
      },
      replyingLabel: "Replying to Wei Jie",
      onClose: () => calls.push("close"),
      closeLabel: "Cancel reply",
      ...overrides,
    },
  };
};

/**
 * The strip as iOS draws it: it places its glass shape in the composer's one host (OWN-2, T13), so it is drawn inside a
 * composer, and what the tests read is the shape the composer's host holds for it, with the rest of the composer left out.
 */
const strip = (overrides: r<Record<string, unknown>> = {}) => {
  const { calls, props } = stripProps(overrides);
  useThemeKind("ios-glass");
  const composer = mount(Composer, {
    text: "",
    onChange: () => undefined,
    placeholder: "Message",
    canSend: false,
    onSend: () => undefined,
    sendLabel: "Send",
    strip: createElement(ReplyStrip, props),
  });
  composer.flush();
  const shape = nodes(composer.tree, "HStack").find((node) =>
    modifiersOf(node).some(
      (modifier) =>
        modifier.$type === "glassEffectId" && modifier.id === "strip",
    ),
  );
  return { tree: shape ?? null, composer: composer.tree, calls };
};

test("the strip shows the reply arrow, the message, the suggestion count and a chevron up; tapping it brings the sheet up and its close button ends the reply", () => {
  const { tree, calls } = strip();
  const button = labelled(
    tree,
    "Show 3 reply suggestions for Wei Jie's message",
  )[0]!;
  expect(button.props.accessibilityRole).toBe("button");
  // The count is the number alone: no sparkle (AD0-49).
  expect(glyphs(tree)).toEqual(["reply", "up", "close"]);
  const words = text(tree);
  expect(words).toContain("Wei Jie");
  expect(words).toContain("Can someone pick up Ah Ma from the clinic at 11?");
  // The count capsule holds the sparkle and the number only.
  expect(words.endsWith("3")).toBe(true);
  call(button, "onPress");
  call(chipButtons(tree, "Cancel reply")[0]!, "onPress");
  expect(calls).toEqual(["expand", "close"]);
  expect(decorations(tree)).toEqual([]);
});

test("the strip shows the sender's name in the secondary tone, cut to a line, over the message, cut to two (ui.md 3.4)", () => {
  const { tree } = strip();
  const lines = nodes(tree, "Text").filter((node) => text(node) !== "3");
  expect(lines.map((node) => text(node))).toEqual([
    "Wei Jie",
    "Can someone pick up Ah Ma from the clinic at 11?",
  ]);
  expect(lines.map((line) => line.props.numberOfLines)).toEqual([1, 2]);
  expect(styleOf(lines[0]!).color).toEqual(env.theme.color.text.secondary);
  expect(styleOf(lines[1]!).color).not.toEqual(env.theme.color.text.secondary);
});

test("the strip is an ordinary row, never a sheet: iOS Liquid Glass with the field's corners, Android a row of the field's tone; one floating control, with full touch targets and press feedback (OWN-2)", () => {
  const { tree } = strip();
  // iOS: the system's regular glass in a rounded rectangle across the composer, nothing the app draws behind it (no fill, rim or shadow).
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  const [glass] = nodes(tree, "HStack").flatMap((node) =>
    modifiersOf(node).filter((modifier) => modifier.$type === "glassEffect"),
  );
  expect(glass).toMatchObject({
    shape: "roundedRectangle",
    cornerRadius: env.theme.radius.messageField,
    glass: { variant: "regular" },
  });
  expect(
    nodes(tree, "HStack").some((node) =>
      modifiersOf(node).some((modifier) => modifier.$type === "background"),
    ),
  ).toBe(false);
  // Android: a row of the field's tonal fill with 16 dp corners.
  onAndroid();
  useThemeKind("android");
  const android = draw(ReplyStrip, {
    name: "Wei Jie",
    text: "Can someone pick up Ah Ma from the clinic at 11?",
    count: 3,
    expand: { onPress: () => undefined, label: "Show" },
    replyingLabel: "Replying to Wei Jie",
    onClose: () => undefined,
    closeLabel: "Cancel reply",
  });
  onIos();
  const surface = nodes(android, "View").find(
    (node) =>
      styleOf(node).backgroundColor ===
      env.theme.color.surface.conversation.quiet,
  );
  expect(styleOf(surface!)).toMatchObject({
    borderRadius: COMPOSER.android.stripRadius,
    overflow: "hidden",
  });
  useThemeKind("ios-glass");
  expect(nodes(tree, "ScrollView")).toHaveLength(0);
  expect(nodes(tree, "GestureDetector")).toHaveLength(0);
  const button = labelled(
    tree,
    "Show 3 reply suggestions for Wei Jie's message",
  )[0]!;
  expect(styleOf(button).minHeight).toBeGreaterThanOrEqual(44);
  expect(pressedStyle(button)).toMatchObject({
    backgroundColor: env.theme.color.state.pressed,
  });
  expect(
    modifierOf(chipButtons(tree, "Cancel reply")[0]!, "frame"),
  ).toMatchObject({ minWidth: 44, minHeight: 44 });
});

test("a strip with no count draws no capsule", () => {
  expect(glyphs(strip({ count: 0 }).tree)).toEqual(["reply", "up", "close"]);
  expect(glyphs(strip({ count: 1 }).tree)).toEqual(["reply", "up", "close"]);
  expect(text(strip({ count: 1 }).tree)).toContain("1");
});

function ask(
  overrides: r<Record<string, unknown>> = {},
  kind: "ios-glass" | "android" = "ios-glass",
) {
  const calls: string[] = [];
  useThemeKind(kind);
  const tree = draw(AskField, {
    text: "",
    state: { answer: null, status: "idle", reason: null },
    autoFocus: false,
    onChange: (value: string) => calls.push(`type ${value}`),
    onSubmit: () => calls.push("submit"),
    onFocus: (focused: boolean) => calls.push(`focus ${focused}`),
    ...overrides,
  });
  return { tree, calls };
}

test('the Ask field is the platform\'s own text field, "Ask…", with no button: what is typed asks as the person types, and the return key asks at once', () => {
  // iOS: SwiftUI's TextField (DR-17, `14f85820`), no React Native input.
  const ios = ask({ autoFocus: true });
  expect(nodes(ios.tree, "TextInput")).toHaveLength(0);
  const field = nodes(ios.tree, "SwiftTextField")[0]!;
  expect(field.props).toMatchObject({
    placeholder: "Ask…",
    maxLength: 500,
    autoFocus: true,
  });
  expect(modifierOf(field, "accessibilityLabel").label).toBe("Ask for a reply");
  expect(modifierOf(field, "submitLabel").submitLabel).toBe("search");
  call(field, "onTextChange", "shorter");
  (modifierOf(field, "onSubmit").eventListener as () => void)();
  call(field, "onFocusChange", true);
  expect(ios.calls).toEqual(["type shorter", "submit", "focus true"]);
  // No Refine button and no icon inside the field (T18): its text and, with text, the system's clear button only.
  expect(text(ios.tree)).not.toContain("Refine");
  expect(glyphs(ios.tree)).toEqual([]);
  expect(nodes(ios.tree, "GlassView")).toHaveLength(0);
  // The field is the system's Liquid Glass (C147): the composer's field shape on the row that holds the text, no fill of the app's own.
  const glass = nodes(ios.tree, "HStack").filter((row) =>
    modifiersOf(row).some((modifier) => modifier.$type === "glassEffect"),
  );
  expect(glass).toHaveLength(1);
  expect(modifierOf(glass[0]!, "glassEffect")).toMatchObject({
    shape: "roundedRectangle",
    cornerRadius: env.theme.radius.messageField,
  });
  expect(nodes(glass[0]!, "SwiftTextField")).toHaveLength(1);
  expect(
    nodes(ios.tree, "View").filter(
      (view) =>
        styleOf(view).backgroundColor === env.theme.color.surface.modal.inset,
    ),
  ).toHaveLength(0);
  // Android: Material 3's filled TextField as a pill, single line, its Search key asking at once.
  const android = ask({}, "android");
  expect(nodes(android.tree, "TextInput")).toHaveLength(0);
  const material = nodes(android.tree, "TextField")[0]!;
  expect(material.props).toMatchObject({
    singleLine: true,
    maxLength: 500,
    autoFocus: false,
    shape: { shape: "pill" },
    keyboardOptions: { imeAction: "search" },
  });
  expect(text(nodes(android.tree, "TextField.Placeholder")[0])).toBe("Ask…");
  expect(nodes(android.tree, "TextField.LeadingIcon")).toHaveLength(0);
  expect(nodes(android.tree, "TextField.TrailingIcon")).toHaveLength(0);
  call(material, "onValueChange", "warmer");
  (material.props.keyboardActions as { onSearch: () => void }).onSearch();
  call(material, "onFocusChanged", false);
  expect(android.calls).toEqual(["type warmer", "submit", "focus false"]);
});

test("a value the app sets that the field did not type, a cleared ask, is written to the native field; its own echoes are not", () => {
  useThemeKind("ios-glass");
  const base = {
    state: { answer: null, status: "idle", reason: null },
    autoFocus: false,
    onSubmit: () => undefined,
    onFocus: () => undefined,
  };
  const typed: string[] = [];
  const props = (value: string) => ({
    ...base,
    text: value,
    onChange: (next: string) => typed.push(next),
  });
  const view = mount(AskField, props(""));
  view.flush();
  const field = () => nodes(view.tree, "SwiftTextField")[0]!;
  // What the latest render's native text was written (the stand-in makes one each render).
  const writes = () => (field().props.text as { writes: string[] }).writes;
  call(field(), "onTextChange", "sh");
  call(field(), "onTextChange", "sho");
  // The app echoes each report after the field has moved on: neither is written back.
  view.update(props("sh"));
  view.flush();
  view.update(props("sho"));
  view.flush();
  expect(writes()).toEqual([]);
  // The clear button's empty text is the app's own, and is written.
  view.update(props(""));
  view.flush();
  expect(writes()).toEqual([""]);
  expect(typed).toEqual(["sh", "sho"]);
});

test("with text, the field has the system's clear button, a full touch target, that empties it (T15, T18)", () => {
  const { tree, calls } = ask({ text: "shorter" });
  const clearOf = (view: unknown) =>
    nodes(view, "Pressable").filter(
      (node) => node.props.accessibilityLabel === "Clear",
    )[0];
  const clear = clearOf(tree)!;
  // A 44 point target round the glyph: the filled circle with a cross, in the tertiary tone, one em of body, not a bare cross.
  const [target] = nodes(clear, "View");
  expect(styleOf(target!)).toMatchObject({ width: 44, height: 44 });
  const [glyph] = nodes(clear, "SymbolView");
  expect(glyph?.props.name).toEqual(ICONS.clear);
  expect(glyph?.props.tintColor).toBe(env.theme.color.text.tertiary);
  call(clear, "onPress");
  expect(calls).toEqual(["type "]);
  expect(clearOf(ask().tree)).toBeUndefined();
});

test("under the field: why no answer came when an ask failed; while one is out there is no line under the field, its row's placeholder says so (R3)", () => {
  expect(
    labelled(
      ask({ state: { answer: null, status: "asking", reason: null } }).tree,
      "Asking…",
    ),
  ).toHaveLength(0);
  const failed = ask({
    state: {
      answer: null,
      status: "failed",
      reason: "No answer came. Try again",
    },
  });
  expect(text(failed.tree)).toContain("No answer came. Try again");
  // The status takes no room of its own while there is nothing to say, and sits 8 under the field (the sheet's row gap) when there is.
  const gap = env.theme.spacing[2];
  const under = (tree: unknown) =>
    nodes(tree, "View").filter(
      (node) => styleOf(node).paddingHorizontal === env.theme.spacing[3],
    );
  expect(styleOf(nodes(failed.tree, "View")[0]!).gap).toBe(gap);
  expect(under(failed.tree)).toHaveLength(1);
  expect(
    under(
      ask({ state: { answer: null, status: "asking", reason: null } }).tree,
    ),
  ).toHaveLength(0);
  expect(under(ask().tree)).toHaveLength(0);
  expect(
    text(ask({ state: { answer: "x", status: "waiting", reason: null } }).tree),
  ).toBe("");
});

test("a reply with no sheet shows the strip without a count or chevron, saying what it answers, and only its close button acts", () => {
  const { tree, calls } = strip({ expand: null, count: 0 });
  expect(glyphs(tree)).toEqual(["reply", "close"]);
  expect(labelled(tree, "Replying to Wei Jie")).toHaveLength(1);
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Cancel reply"]);
  call(chipButtons(tree, "Cancel reply")[0]!, "onPress");
  expect(calls).toEqual(["close"]);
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
    sendersPending: false,
  };
  const found = sheetMessage("message-1", chat);
  expect(found.original).toMatchObject({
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

test("on Android the sheet's suggestions are the same rows, with a ripple for press feedback, and picking one fills the composer", () => {
  const calls: string[] = [];
  onAndroid();
  useThemeKind("android");
  const tree = draw(SheetOptions, {
    answer: null,
    view: { kind: "options", options: SUGGESTED },
    onPick: (value: string) => calls.push(`pick ${value}`),
    onOpenSource: () => undefined,
    onRetry: () => undefined,
  });
  const [list] = nodes(tree, "View").filter(
    (node) => node.props.accessibilityLabel === "Reply suggestions",
  );
  expect(list).toBeDefined();
  const rows = OPTIONS.map((option) => labelled(tree, option)[0]!);
  for (const row of rows) {
    expect(row.props).toMatchObject({
      accessibilityRole: "button",
      accessibilityHint: "Puts this reply in the message field",
    });
    expect(row.props.android_ripple).toBeDefined();
    expect(glyphs(row)).toEqual(["insert"]);
  }
  // Raised on the modal surface, as on iOS, with no elevation.
  expect(
    nodes(tree, "View").filter(
      (node) =>
        styleOf(node).backgroundColor ===
        env.theme.color.surface.conversation.reply,
    ),
  ).toHaveLength(3);
  expect(decorations(tree)).toEqual([]);
  call(rows[1]!, "onPress");
  expect(calls).toEqual([`pick ${OPTIONS[1]}`]);
  onIos();
});
