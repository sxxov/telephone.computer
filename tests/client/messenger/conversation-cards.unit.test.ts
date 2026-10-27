import { expect, test } from "bun:test";
import {
  bubbleFixture,
  call,
  draw,
  glyphs,
  labelled,
  loadSource,
  nodes,
  symbols,
  styleOf,
  text,
  env,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { onAndroid, onIos } from "./native-conversation.support";
import {
  createElement,
  load,
  modifierOf,
  modifiersOf,
  pressable,
  pressedStyle,
} from "./ui.support";
import { iosStyleOf } from "./ui-kit.support";
import { warmRoles } from "./ui-glyph.support";
import { option } from "./suggestion-options.support";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import { CONVERSATION } from "../../../packages/client/messenger/src/ui/theme/conversation";

const iconMetrics = (await load("primitives/iconSize.ts", "iconMetrics")) as (
  theme: unknown,
  size: string,
  fontScale: number,
) => { requested: number };
const InlineSuggestions = await load(
  "domain/conversation/InlineSuggestions.tsx",
  "InlineSuggestions",
);
const SuggestionList = await load(
  "domain/conversation/SuggestionList.tsx",
  "SuggestionList",
);
const RepliedQuote = await load(
  "domain/conversation/RepliedQuote.tsx",
  "RepliedQuote",
);
const IconButton = await load("controls/IconButton.tsx", "IconButton");
const SendRows = await loadSource(
  "features/conversation/components/SendRows.tsx",
  "SendRows",
);

// The inline group (C137) and the user's own sends with their U05 marks. The
// message memories sheet is in memory-sheet.unit.test.ts.

const OPTIONS = [
  "I can pick her up, I'll leave at 10:30",
  "Can't make 11, can someone else go? I can do 12:30",
  "Which clinic ah? Send me the location",
];
const FILL = "Put in the message field";

/** The kit's inline group on a platform, with the Android symbols its icon button takes already drawn. */
async function group(
  overrides: r<Record<string, unknown>> = {},
  kind: "ios" | "android" = "ios",
) {
  const calls: string[] = [];
  const props = {
    bubble: createElement("View", { testID: "bubble" }),
    shown: true,
    replied: null,
    suggestions: OPTIONS.slice(0, 2),
    status: null,
    onFill: (value: string) => calls.push(`fill:${value}`),
    onMore: () => calls.push("more"),
    moreLabel: "Show more reply suggestions",
    ...overrides,
  };
  useThemeKind(kind);
  if (kind === "android") {
    onAndroid();
    await warmRoles(["insert"], env.theme.color.text.primary);
  } else onIos();
  const tree = draw(InlineSuggestions, props);
  onIos();
  return { tree, calls };
}

const testIds = (tree: unknown) =>
  nodes(tree, "View").flatMap((node) =>
    typeof node.props.testID === "string" ? [node.props.testID] : [],
  );

test("the group is one surface holding the message's bubble at its top and its suggestions under it, with no caption and no sparkle", async () => {
  const { tree } = await group({ suggestions: OPTIONS });
  const [surface] = nodes(tree, "View");
  // The incoming bubble's own surface (the raised step), as wide as a bubble may be, at the incoming side.
  expect(surface?.props.testID).toBe("inline-suggestions");
  expect(styleOf(surface!)).toMatchObject({
    width: "78%",
    alignSelf: "flex-start",
    overflow: "hidden",
    borderRadius: env.theme.radius.inlineCard,
    backgroundColor: env.theme.color.surface.screen.raised,
  });
  expect(testIds(tree)[1]).toBe("bubble");
  expect(text(tree)).not.toContain("Suggested");
  expect(glyphs(tree)).not.toContain("memory");
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  // Two suggestions at most; the third is the sheet's.
  expect(text(tree)).toContain(OPTIONS[1]!);
  expect(text(tree)).not.toContain(OPTIONS[2]!);
});

test("while the group is not shown the bubble stands alone at a bubble's width, with no suggestions", async () => {
  const { tree } = await group({ shown: false });
  expect(testIds(tree)).toEqual(["bubble"]);
  expect(nodes(tree, "View")[0]?.props.style).toEqual({ maxWidth: "78%" });
  expect(text(tree)).not.toContain(OPTIONS[0]);
  expect(labelled(tree, "Show more reply suggestions")).toHaveLength(0);
});

test("the first suggestion's words and its 'Put in the message field' button both fill the composer, and nothing here sends", async () => {
  for (const kind of ["ios", "android"] as const) {
    const { tree, calls } = await group({}, kind);
    const first = labelled(tree, OPTIONS[0]!)[0]!;
    expect(first.props).toMatchObject({
      accessibilityRole: "button",
      accessibilityHint: "Puts this reply in the message field",
    });
    call(first, "onPress");
    const button = pressable(tree, FILL);
    call(button, "onPress");
    expect({ kind, calls }).toEqual({
      kind,
      calls: [`fill:${OPTIONS[0]}`, `fill:${OPTIONS[0]}`],
    });
    // R3-27: no Send, no accent disc; one quiet button.
    expect(labelled(tree, "Send this reply")).toHaveLength(0);
    expect(glyphs(tree)).not.toContain("send");
    expect(pressable(tree, FILL).props.disabled).toBe(false);
  }
});

test("that button is the kit's icon button: secondary, small, with the insert glyph", async () => {
  const reference = (kind: "ios" | "android") => {
    useThemeKind(kind);
    if (kind === "android") onAndroid();
    const tree = draw(IconButton, {
      icon: "insert",
      emphasis: "secondary",
      size: "small",
      accessibilityLabel: FILL,
      onPress: () => undefined,
    });
    onIos();
    return pressable(tree, FILL).props.native as Node;
  };
  const ios = (await group({}, "ios")).tree;
  const inGroup = pressable(ios, FILL).props.native as Node;
  expect(inGroup.type).toBe(reference("ios").type);
  // iOS: the kit's quiet fill (the prominent one is Send's) and the insert glyph.
  expect(iosStyleOf(inGroup)).toBe("quiet");
  const kinds = (node: r<Node>) =>
    modifiersOf(node).map((modifier) => modifier.$type);
  expect(kinds(inGroup)).toEqual(kinds(reference("ios")));
  // The small circle, the same as the kit's own small icon button.
  expect(modifierOf(nodes(inGroup, "SwiftImage")[0]!, "frame")).toEqual(
    modifierOf(nodes(reference("ios"), "SwiftImage")[0]!, "frame"),
  );
  expect(glyphs(inGroup)).toEqual(["insert"]);
  // Android: Material's tonal icon button, not the filled one that Send is.
  const android = (await group({}, "android")).tree;
  const material = pressable(android, FILL).props.native as Node;
  expect(material.type).toBe("IconButtonView");
  expect(material.props.variant).toBe("tonal");
  expect(material.props.size).toBe(reference("android").props.size);
  expect(material.props.icon).toBe(reference("android").props.icon);
});

test("the second suggestion is the same item as the first, fading out under a native gradient into the group, and opens the reply sheet", async () => {
  const { tree, calls } = await group();
  const more = labelled(tree, "Show more reply suggestions")[0]!;
  expect(text(more)).toBe(OPTIONS[1]!);
  call(more, "onPress");
  expect(calls).toEqual(["more"]);
  // Both items share the box: the same fill, corners and type.
  const boxes = nodes(tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor === env.theme.color.surface.screen.inset,
  );
  expect(boxes).toHaveLength(2);
  for (const box of boxes)
    expect(styleOf(box)).toMatchObject({
      borderRadius: env.theme.radius.inlineCardInner,
      overflow: "hidden",
    });
  const lines = nodes(tree, "Text").map((node) => [
    text(node),
    node.props.numberOfLines,
  ]);
  expect(lines).toContainEqual([OPTIONS[0]!, 3]);
  // The second is one whole line, never cut through its letters, and fades: clear down to below its words, then to the group's own surface at its bottom, a native vector gradient (the words stay legible, AD1-14).
  expect(lines).toContainEqual([OPTIONS[1]!, 1]);
  expect(styleOf(boxes[1]!).maxHeight).toBeUndefined();
  const [fade] = nodes(boxes[1], "Svg");
  expect(fade?.props).toMatchObject({
    pointerEvents: "none",
    accessibilityElementsHidden: true,
    preserveAspectRatio: "none",
  });
  // iOS: the token's plain value in this appearance, which the vector renderer can draw (a dynamic colour it cannot).
  const surface = COLOR_ROLES.surface.screen.raised.ios[env.theme.scheme];
  const stops = nodes(fade, "Stop").map((stop) => stop.props);
  expect(stops).toEqual([
    { offset: CONVERSATION.group.fadeFrom, stopColor: surface, stopOpacity: 0 },
    { offset: "1", stopColor: surface, stopOpacity: 1 },
  ]);
  expect(nodes(fade, "Path")[0]?.props.fill).toBe("url(#fade)");
  // Only the second item fades.
  expect(nodes(boxes[0], "Svg")).toHaveLength(0);
  // The row says what it does: the strip's own chevron up, "brings the sheet up", is at its end (AD1-14).
  expect(nodes(boxes[1], "SymbolView")).toHaveLength(1);
  expect(nodes(boxes[0], "SymbolView")).toHaveLength(0);
  // It is the glyph of the Fill arrow's own size, centred in a box of that button's whole touch target, so the two glyphs share one column (AD2-5, AD3-7).
  const [chevron] = nodes(boxes[1], "SymbolView");
  const target = env.theme.size.hit;
  expect(chevron?.props.size).toBe(
    iconMetrics(env.theme, "iconButtonSmall", 1).requested,
  );
  const holder = nodes(boxes[1], "View").find(
    (node) => styleOf(node).width === target,
  );
  expect(styleOf(holder!)).toMatchObject({
    width: target,
    height: target,
    alignItems: "center",
    justifyContent: "center",
  });
});

test("the second suggestion keeps the first's height and padding: the fade covers its lower part and adds none", async () => {
  const { tree } = await group();
  const more = labelled(tree, "Show more reply suggestions")[0]!;
  const first = labelled(tree, OPTIONS[0]!)[0]!;
  // The same minimum, so a one-line item is the Fill arrow's touch target tall whichever it is, and the same vertical padding around the words.
  expect(styleOf(more).minHeight).toBe(env.theme.size.hit);
  expect(styleOf(first).minHeight).toBe(env.theme.size.hit);
  const words = nodes(more, "View").find(
    (node) => styleOf(node).paddingVertical === CONVERSATION.group.itemPadV,
  );
  expect(words).toBeDefined();
  expect(styleOf(first).paddingVertical).toBe(CONVERSATION.group.itemPadV);
  // No padding of the fade's own under the words.
  expect(styleOf(more).paddingBottom).toBeUndefined();
  // Each ends in a slot of the Fill button's touch target, so the arrow and the chevron are centred on one column and the words do not move when the arrow's native view arrives.
  const slots = nodes(tree, "View").filter(
    (node) =>
      styleOf(node).width === env.theme.size.hit &&
      styleOf(node).height === env.theme.size.hit,
  );
  expect(slots).toHaveLength(2);
  expect(nodes(slots[0], "SwiftButton").length).toBe(1);
  expect(nodes(slots[1], "SymbolView")).toHaveLength(1);
});

test("the reply sheet draws the Fill arrow at the inline arrow's size and weight, in the text's own tone, not a lighter grey (AD3-1)", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(SuggestionList, {
      items: [{ key: "a", text: "Yes, see you then" }],
      onPick: () => undefined,
    });
    const [arrow] = symbols(tree, "insert");
    expect(arrow?.props.size).toBe(
      iconMetrics(env.theme, "iconButtonSmall", 1).requested,
    );
    expect(arrow?.props.tintColor).toBe(env.theme.color.text.primary);
    // iOS: the one weight of a symbol on its own (medium), as the icon button's glyph is drawn; the
    // sheet's arrow is a SymbolView, which asks a step heavier to draw as heavy as SwiftUI's medium.
    expect(arrow?.props.weight).toBe(kind === "ios" ? "semibold" : undefined);
  }
  onIos();
});

test("the items have press feedback: iOS highlights a pressed one, Android ripples", async () => {
  const { tree } = await group();
  for (const label of [OPTIONS[0]!, "Show more reply suggestions"])
    expect(pressedStyle(labelled(tree, label)[0]!), label).toMatchObject({
      backgroundColor: env.theme.color.state.pressed,
    });
  const android = await group({}, "android");
  for (const label of [OPTIONS[0]!, "Show more reply suggestions"])
    expect(
      labelled(android.tree, label)[0]?.props.android_ripple,
      label,
    ).toBeDefined();
});

test("a real reply comes first, after the message, as '<Name> already replied' with its quote", async () => {
  const { tree } = await group({
    replied: createElement(RepliedQuote, {
      name: "Daniel",
      text: "I'm near there, I can go",
    }),
  });
  const body = text(tree);
  expect(body.indexOf("Daniel already replied")).toBeGreaterThanOrEqual(0);
  expect(body.indexOf("Daniel already replied")).toBeLessThan(
    body.indexOf(OPTIONS[0]!),
  );
  expect(body).toContain("I'm near there, I can go");
  expect(glyphs(tree)[0]).toBe("reply");
  // The state the row tells is never cut off mid-word at the largest text: its header may take a second line, never an ellipsis after the verb's start.
  const header = nodes(tree, "Text").find((node: r<Node>) =>
    text(node).includes("already replied"),
  );
  expect(header?.props.numberOfLines).toBe(2);
  // Without a real reply there is no such row: nothing is inferred.
  expect(text((await group()).tree)).not.toContain("already replied");
});

test("while there are no suggestions the group says why in the first item's place, with Try again where it helps", async () => {
  expect(
    text(
      (
        await group({
          suggestions: [],
          status: { text: "Reading suggestions…" },
        })
      ).tree,
    ),
  ).toContain("Reading suggestions…");
  expect(
    text(
      (
        await group({
          suggestions: [],
          status: { text: "Preparing suggestions…" },
        })
      ).tree,
    ),
  ).toContain("Preparing suggestions…");
  const calls: string[] = [];
  const failed = await group({
    suggestions: [],
    status: {
      text: "Suggestions are not ready. Try again",
      retry: { label: "Try again", onPress: () => calls.push("retry") },
    },
  });
  call(pressable(failed.tree, "Try again"), "onPress");
  expect(calls).toEqual(["retry"]);
  // Nothing to say and nothing to show: the group is the message alone.
  const bare = await group({ suggestions: [], status: null });
  expect(labelled(bare.tree, FILL)).toHaveLength(0);
  expect(nodes(bare.tree, "Pressable")).toHaveLength(0);
  // One suggestion: nothing fades, and nothing opens the sheet from the group.
  const one = await group({ suggestions: [OPTIONS[0]] });
  expect(labelled(one.tree, "Show more reply suggestions")).toHaveLength(0);
  expect(pressable(one.tree, FILL)).toBeDefined();
});

const record = (
  index: number,
  status: string,
  extra: r<Record<string, unknown>> = {},
) => ({
  key: `command-${String(index)}`,
  gap: 8,
  bubble: bubbleFixture({
    mine: true,
    text: `send ${String(index)}`,
    status:
      status === "sending" ? "sending" : status === "sent" ? "sent" : null,
  }),
  attachment: null,
  mark: status,
  retry: false,
  ...extra,
});

function sends(
  rows: readonly unknown[],
  extra: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  useThemeKind("ios-glass");
  const tree = draw(SendRows, {
    rows,
    hasOlder: false,
    onLoadOlder: () => calls.push("older"),
    onRetry: () => calls.push("retry"),
    ...extra,
  });
  return { tree, calls };
}

test("a send on its way shows the clock and a sent one the check, with nothing under the bubble", () => {
  const { tree } = sends([record(1, "sending"), record(2, "sent")]);
  expect(glyphs(tree)).toEqual(["clock", "check"]);
  expect(text(tree)).not.toContain("Not sent");
  expect(text(tree)).not.toContain("Couldn't send");
});

test("a send that did not go but can be tried again says 'Not sent ·' in red with a Retry button", () => {
  const { tree, calls } = sends([record(1, "not_sent", { retry: true })]);
  // The alert beside the bubble, no clock or check inside it.
  expect(glyphs(tree)).toEqual(["warning"]);
  expect(symbols(tree, "warning")[0]?.props.tintColor).toBe(
    env.theme.color.status.destructive,
  );
  const notSent = nodes(tree, "Text").find(
    (node) => text(node) === "Not sent ·",
  )!;
  expect(styleOf(notSent).color).toBe(env.theme.color.status.destructive);
  // Retry is the kit's button, named for the send it retries.
  const retry = nodes(tree, "Pressable").find(
    (node) => text(node) === "Retry",
  )!;
  expect(retry.props.accessibilityLabel).toBe("Retry sending: send 1");
  expect(retry.props.disabled).toBe(false);
  call(retry, "onPress");
  expect(calls).toEqual(["retry"]);
});

test("a send that cannot be tried again says 'Not sent' without a button", () => {
  const { tree } = sends([record(1, "not_sent")]);
  expect(nodes(tree, "Pressable").some((node) => text(node) === "Retry")).toBe(
    false,
  );
  expect(text(tree)).toContain("Not sent");
  expect(text(tree)).not.toContain("Not sent ·");
});

test("a send that is permanently not sent shows the Failed icon and 'Couldn't send' in red, with no Retry", () => {
  const { tree } = sends([record(1, "failed")]);
  expect(glyphs(tree)).toEqual(["warning"]);
  const line = nodes(tree, "Text").find(
    (node) => text(node) === "Couldn't send",
  )!;
  expect(styleOf(line).color).toBe(env.theme.color.status.destructive);
  expect(nodes(tree, "Pressable").some((node) => text(node) === "Retry")).toBe(
    false,
  );
});

test("a send the source did not confirm says so quietly and is never retried", () => {
  const { tree } = sends([
    record(1, "unconfirmed", {
      bubble: bubbleFixture({ mine: true, status: "sent" }),
    }),
  ]);
  const line = nodes(tree, "Text").find(
    (node) => text(node) === "Sent, not confirmed",
  )!;
  // Quietly: the secondary label, not the failure colour; and no warning glyph or button.
  expect(styleOf(line).color).toBe(env.theme.color.text.secondary);
  expect(glyphs(tree)).not.toContain("warning");
  expect(nodes(tree, "Pressable")).toHaveLength(0);
});

test("an attachment is named inside its bubble, and older sends can be read on request", () => {
  const withPhoto = sends([
    record(1, "sending", { attachment: "Photo: lunch.jpg" }),
  ]);
  expect(text(withPhoto.tree)).toContain("Photo: lunch.jpg");
  expect(glyphs(withPhoto.tree)).toContain("photo");
  const older = sends([], { hasOlder: true });
  // "Older sent messages" is the kit's button.
  const button = pressable(older.tree, "Older sent messages");
  expect(button.props.disabled).toBe(false);
  call(button, "onPress");
  expect(older.calls).toEqual(["older"]);
  expect(
    draw(SendRows, {
      rows: [],
      hasOlder: false,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
    }),
  ).toBeNull();
});

test("Retry and Older sent messages are the kit's buttons: the platform's native button on each", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    if (kind === "android") onAndroid();
    const tree = draw(SendRows, {
      rows: [record(1, "not_sent", { retry: true })],
      hasOlder: true,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
    });
    onIos();
    for (const label of ["Retry sending: send 1", "Older sent messages"]) {
      const button = pressable(tree, label);
      // A native button of the platform, not a view drawn here.
      expect(
        String((button.props.native as Node).type),
        `${kind} ${label}`,
      ).toMatch(/Button/u);
    }
  }
});

test("on Android the two suggestions are segments of one M3 Expressive list in the group, and the first has the quiet tonal icon button", async () => {
  const { tree } = await group({}, "android");
  const [surface] = nodes(tree, "View");
  // The group: M3's large shape (the theme's inline card) on the incoming bubble's surface.
  expect(styleOf(surface!)).toMatchObject({
    borderRadius: env.theme.radius.inlineCard,
    backgroundColor: env.theme.color.surface.screen.raised,
  });
  const [list] = nodes(tree, "View").filter(
    (node) => node.props.accessibilityLabel === "Reply suggestions",
  );
  expect(styleOf(list!).gap).toBe(2);
  const boxes = nodes(tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor === env.theme.color.surface.screen.inset,
  );
  // Concentric with the group outside (the theme's inner radius), extra small where they meet.
  const outer = env.theme.radius.inlineCardInner;
  expect(boxes.map((box) => styleOf(box))).toEqual([
    expect.objectContaining({
      borderTopLeftRadius: outer,
      borderBottomLeftRadius: 4,
    }),
    expect.objectContaining({
      borderTopLeftRadius: 4,
      borderBottomLeftRadius: outer,
    }),
  ]);
  const material = pressable(tree, FILL).props.native as Node;
  expect(material.props.variant).toBe("tonal");
  // One suggestion alone is the whole group: concentric at both ends.
  const single = (await group({ suggestions: [OPTIONS[0]] }, "android")).tree;
  const [only] = nodes(single, "View").filter(
    (node) =>
      styleOf(node).backgroundColor === env.theme.color.surface.screen.inset,
  );
  expect(styleOf(only!)).toMatchObject({
    borderTopLeftRadius: outer,
    borderBottomLeftRadius: outer,
  });
});
