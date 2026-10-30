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
import { visible } from "./ui-nodes.support";
import {
  createElement,
  load,
  modifierOf,
  modifiersOf,
  mount,
  pressable,
  pressedStyle,
} from "./ui.support";
import { fakeTimers } from "./timers.support";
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
const PendingMessage = await loadSource(
  "features/conversation/components/PendingMessage.tsx",
  "PendingMessage",
);

// The inline group (C137) and the user's own sends, in the timeline, with their U05 marks. The
// message memories sheet is in memory-sheet.unit.test.ts.

const OPTIONS = [
  "I can pick her up, I'll leave at 10:30",
  "Can't make 11, can someone else go? I can do 12:30",
  "Which clinic ah? Send me the location",
];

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
    ...overrides,
  };
  useThemeKind(kind);
  if (kind === "android") {
    onAndroid();
    await warmRoles(["insert"], env.theme.color.text.secondary);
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
    backgroundColor: env.theme.color.surface.conversation.bubble,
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
});

test("both suggestions are one row each that fills the composer on a tap, and nothing here sends (OWN-5)", async () => {
  for (const kind of ["ios", "android"] as const) {
    const { tree, calls } = await group({}, kind);
    for (const option of OPTIONS.slice(0, 2)) {
      const row = labelled(tree, option)[0]!;
      expect(row.props).toMatchObject({
        accessibilityRole: "button",
        accessibilityHint: "Puts this reply in the message field",
      });
      call(row, "onPress");
    }
    expect({ kind, calls }).toEqual({
      kind,
      calls: [`fill:${OPTIONS[0]}`, `fill:${OPTIONS[1]}`],
    });
    // R3-27: no Send, no accent disc, and no button of its own at the row's end: the row is the target. The route to every option is the strip's Expand.
    expect(labelled(tree, "Send this reply")).toHaveLength(0);
    expect(glyphs(tree)).not.toContain("send");
    expect(labelled(tree, "Put in the message field")).toHaveLength(0);
    expect(labelled(tree, "Show more reply suggestions")).toHaveLength(0);
    expect(nodes(tree, "SwiftButton")).toHaveLength(0);
    expect(nodes(tree, "IconButtonView")).toHaveLength(0);
  }
});

test("a suggestion row still arriving is empty for its first 100 ms, then draws its placeholder lines; an answer inside that time shimmers never (cold-3 New 4, C146)", () => {
  useThemeKind("ios");
  onIos();
  const timers = fakeTimers();
  const props = {
    bubble: createElement("View", { testID: "bubble" }),
    shown: true,
    replied: null,
    suggestions: [],
    loading: true,
    status: null,
    onFill: () => undefined,
    timers,
  };
  /** The placeholder lines that draw: a row's lines sit in a view at opacity 0 until the grace is over. */
  const drawnLines = (tree: unknown) =>
    nodes(tree, "View").filter((node) => styleOf(node).opacity === 1);
  const hidden = (tree: unknown) =>
    nodes(tree, "View").filter((node) => styleOf(node).opacity === 0);
  const late = mount(InlineSuggestions, props);
  late.flush();
  // Both rows are at their final size and empty.
  expect(hidden(late.tree)).toHaveLength(2);
  expect(drawnLines(late.tree)).toHaveLength(0);
  timers.advance(99);
  late.flush();
  expect(hidden(late.tree)).toHaveLength(2);
  timers.advance(1);
  late.flush();
  expect(hidden(late.tree)).toHaveLength(0);
  expect(drawnLines(late.tree)).toHaveLength(2);
  late.unmount();

  // Words that arrive at 60 ms replace the empty rows: the lines were never drawn.
  const early = mount(InlineSuggestions, props);
  early.flush();
  timers.advance(60);
  early.flush();
  expect(drawnLines(early.tree)).toHaveLength(0);
  // The cross-fade that replaces the empty rows starts two frames after its views mount (`Reveal`): its timer is run here.
  const realTimeout = globalThis.setTimeout;
  const frames: (() => void)[] = [];
  globalThis.setTimeout = ((run: () => void) =>
    frames.push(run)) as unknown as typeof setTimeout;
  try {
    early.update({
      ...props,
      loading: false,
      suggestions: OPTIONS.slice(0, 2),
    });
    early.flush();
    for (const run of frames.splice(0)) run();
  } finally {
    globalThis.setTimeout = realTimeout;
  }
  early.flush();
  timers.advance(1_000);
  early.flush();
  expect(drawnLines(early.tree)).toHaveLength(0);
  expect(text(early.tree)).toContain(OPTIONS[0]!);
  early.unmount();
});

test("both rows carry the one Insert glyph at the same size, tone and column, smaller than the words and subordinate to them (OWN-5)", async () => {
  for (const kind of ["ios", "android"] as const) {
    const { tree } = await group({}, kind);
    const boxes = nodes(tree, "View").filter(
      (node) =>
        styleOf(node).backgroundColor ===
        env.theme.color.surface.conversation.reply,
    );
    expect(boxes).toHaveLength(2);
    const arrows = symbols(tree, "insert");
    expect(arrows).toHaveLength(2);
    const [first, second] = arrows;
    expect(first?.props.size).toBe(second?.props.size);
    expect(first?.props.tintColor).toBe(second?.props.tintColor);
    expect(first?.props.weight).toBe(second?.props.weight);
    // The caption's em, in the secondary tone, never the words' own.
    expect(first?.props.size).toBe(
      iconMetrics(env.theme, "caption", 1).requested,
    );
    expect(first?.props.tintColor).toBe(env.theme.color.text.secondary);
    expect(first?.props.size as number).toBeLessThan(
      env.theme.textStyle.body.rn.fontSize,
    );
    // The glyph stands the page's margin from each row's end, the same in both rows and in the sheet's rows, and the words end a gap before it, so they never move for it (one inset in every container, OWN-5).
    const glyphBoxes = nodes(tree, "View").filter(
      (node) =>
        styleOf(node).position === "absolute" &&
        styleOf(node).right === env.theme.spacing[4] &&
        symbols(node, "insert").length === 1,
    );
    expect(glyphBoxes).toHaveLength(2);
    for (const box of glyphBoxes)
      expect(styleOf(box)).toMatchObject({
        top: 0,
        bottom: 0,
        justifyContent: "center",
      });
    const pressing = nodes(tree, "Pressable").filter(
      (node) => node.props.accessibilityRole === "button",
    );
    expect(pressing).toHaveLength(2);
    expect(styleOf(pressing[0]!).paddingRight).toBe(
      styleOf(pressing[1]!).paddingRight,
    );
    // No chevron: the glyph on the second row is the first's.
    expect(glyphs(tree)).not.toContain("up");
  }
});

test("the second suggestion is the same row as the first, its lower part fading into the group under a native gradient, glyph above the fade", async () => {
  const { tree } = await group();
  // Both rows share the box: the same fill, corners and type.
  const boxes = nodes(tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor ===
      env.theme.color.surface.conversation.reply,
  );
  expect(boxes).toHaveLength(2);
  for (const box of boxes)
    expect(styleOf(box)).toMatchObject({
      borderRadius: env.theme.radius.inlineCardInner,
      overflow: "hidden",
    });
  // Both are one line, truncated: the group's height is constant (OWN-6), the whole reply is in the field once tapped.
  const lines = nodes(tree, "Text").map((node) => [
    text(node),
    node.props.numberOfLines,
  ]);
  expect(lines).toContainEqual([OPTIONS[0]!, 1]);
  expect(lines).toContainEqual([OPTIONS[1]!, 1]);
  // Only the second fades: clear at the top of its cover (the words' top), to the group's own surface at the row's bottom, one native vector gradient across the words (C137, UL-74).
  expect(nodes(boxes[0], "Svg")).toHaveLength(0);
  const [fade] = nodes(boxes[1], "Svg");
  expect(fade?.props).toMatchObject({
    pointerEvents: "none",
    accessibilityElementsHidden: true,
    preserveAspectRatio: "none",
  });
  // iOS: the token's plain value in this appearance, which the vector renderer can draw (a dynamic colour it cannot).
  const surface = COLOR_ROLES.surface.conversation.bubble.ios[env.theme.scheme];
  const stops = nodes(fade, "Stop").map((stop) => stop.props);
  expect(stops).toEqual([
    { offset: "0", stopColor: surface, stopOpacity: 0 },
    { offset: "1", stopColor: surface, stopOpacity: 1 },
  ]);
  expect(nodes(fade, "Path")[0]?.props.fill).toBe("url(#fade)");
  // The fade is one cover across the row's whole width, clipped by the row's own shape (the box), with the glyph drawn after it, so the glyph sits above it, solid; the fade stopped short of the row's end on Android and left a tab of the row's fill (OWN-5).
  const parts = (boxes[1]!.props.children as Node[]).flat();
  const fadeAt = parts.findIndex((part) => nodes(part, "Svg").length > 0);
  const glyphAt = parts.findIndex(
    (part) => nodes(part, "SymbolView").length > 0,
  );
  expect(fadeAt).toBeGreaterThan(0);
  expect(glyphAt).toBeGreaterThan(fadeAt);
  expect(styleOf(parts[fadeAt]!)).toMatchObject({
    position: "absolute",
    top: CONVERSATION.group.itemPadV,
    left: 0,
    right: 0,
    bottom: 0,
  });
});

test("the second suggestion's fade starts above its words' baseline at every text size, and ends in the group's tone at the row's bottom (UL-74)", async () => {
  // The owner's "it doesn't gradient fade out the second suggestion": a start at 70 % of the row sat below the words, so only
  // the row's empty foot changed. The fade is anchored to the words' top instead, which no text size moves.
  try {
    for (const kind of ["ios", "android"] as const)
      for (const fontScale of [0.85, 1, 1.3, 2]) {
        env.window.fontScale = fontScale;
        const { tree } = await group({}, kind);
        const row = nodes(tree, "View").filter(
          (node) =>
            styleOf(node).backgroundColor ===
            env.theme.color.surface.conversation.reply,
        )[1]!;
        const label = `${kind} at ${String(fontScale)}x`;
        const pad = CONVERSATION.group.itemPadV;
        // The row's layout: as tall as its words and their padding, or a touch target, with the words centred in it.
        const lineHeight = env.theme.textStyle.body.rn.lineHeight * fontScale;
        const wordsHeight = 2 * pad + lineHeight;
        const height = Math.max(env.theme.size.hit, wordsHeight);
        const lineTop = (height - wordsHeight) / 2 + pad;
        const baseline = lineTop + 0.75 * lineHeight;
        const cover = (row.props.children as Node[])
          .flat()
          .find((part) => nodes(part, "Svg").length > 0)!;
        const top = styleOf(cover).top as number;
        const [clear] = nodes(cover, "Stop");
        const start = top + Number(clear?.props.offset) * (height - top);
        expect(start, label).toBeLessThan(baseline);
        expect(start, label).toBeLessThanOrEqual(lineTop);
        // It runs to the row's bottom, where the words' padding below them is the group's own tone.
        expect(styleOf(cover).bottom, label).toBe(0);
        expect(nodes(cover, "Stop").at(-1)?.props, label).toMatchObject({
          offset: "1",
          stopOpacity: 1,
        });
      }
  } finally {
    env.window.fontScale = 1;
  }
});

test("the second suggestion keeps the first's height and padding: the fade covers its lower part and adds none", async () => {
  const { tree } = await group();
  const second = labelled(tree, OPTIONS[1]!)[0]!;
  const first = labelled(tree, OPTIONS[0]!)[0]!;
  // The same minimum, so a one-line row is a touch target tall whichever it is, and the same vertical padding around the words.
  expect(styleOf(second).minHeight).toBe(env.theme.size.hit);
  expect(styleOf(first).minHeight).toBe(env.theme.size.hit);
  for (const row of [first, second]) {
    const words = nodes(row, "View").find(
      (node) => styleOf(node).paddingVertical === CONVERSATION.group.itemPadV,
    );
    expect(words).toBeDefined();
    expect(styleOf(row).paddingBottom).toBeUndefined();
  }
});

test("the reply sheet draws the same Insert glyph as the inline rows: their size, weight and tone (OWN-5)", async () => {
  for (const kind of ["ios", "android"] as const) {
    const inline = symbols((await group({}, kind)).tree, "insert")[0];
    useThemeKind(kind);
    const tree = draw(SuggestionList, {
      items: [{ key: "a", text: "Yes, see you then" }],
      onPick: () => undefined,
    });
    const [arrow] = symbols(tree, "insert");
    expect(arrow?.props.size).toBe(inline?.props.size);
    expect(arrow?.props.tintColor).toBe(env.theme.color.text.secondary);
    expect(arrow?.props.weight).toBe(inline?.props.weight);
  }
  onIos();
});

test("the items have press feedback: iOS highlights a pressed one, Android ripples", async () => {
  const { tree } = await group();
  for (const label of [OPTIONS[0]!, OPTIONS[1]!])
    expect(pressedStyle(labelled(tree, label)[0]!), label).toMatchObject({
      backgroundColor: env.theme.color.state.pressed,
    });
  const android = await group({}, "android");
  for (const label of [OPTIONS[0]!, OPTIONS[1]!])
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
  // The state the row tells never loses its verb: the name is cut first, on one line, and "already replied" stays whole (OWN-4's check, the largest text).
  const [name] = nodes(tree, "Text").filter(
    (node: r<Node>) => text(node) === "Daniel",
  );
  expect(name?.props.numberOfLines).toBe(1);
  const verb = nodes(tree, "Text").find(
    (node: r<Node>) => text(node).trim() === "already replied",
  );
  expect(verb?.props.numberOfLines).toBe(1);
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
  expect(nodes(bare.tree, "Pressable")).toHaveLength(0);
  // One suggestion: nothing fades, and it is the one row that fills the composer.
  const one = await group({ suggestions: [OPTIONS[0]] });
  expect(nodes(one.tree, "Svg")).toHaveLength(0);
  expect(labelled(one.tree, OPTIONS[0]!)).toHaveLength(1);
});

/** A send of the user's the source has not echoed, as the timeline's row and what it knows of the send. */
function pendingRow(
  index: number,
  mark: string,
  extra: r<Record<string, unknown>> = {},
) {
  const words = `send ${String(index)}`;
  return {
    row: {
      kind: "message",
      key: `send:command-${String(index)}`,
      event: {
        sequence: `9000000000000000${String(index).padStart(3, "0")}`,
        messageId: `pending-command-${String(index)}`,
        partId: "",
        senderId: "me",
        sentAt: "2026-10-01T08:00:00.000Z",
        text: words,
        edited: false,
        removed: false,
        replyTo: null,
        media: null,
        mediaKind: null,
        mediaName: null,
        mediaSize: null,
        mediaDurationMs: null,
      },
      mine: true,
      position: "single",
      showName: false,
      avatar: "none",
      gap: 8,
    },
    send: {
      commandId: `command-${String(index)}`,
      mark,
      attachment: null,
      retry: false,
      at: 0,
      quote: null,
      ...extra,
    },
  };
}

function sends(
  fixture: r<ReturnType<typeof pendingRow>>,
  platform: "ios-glass" | "android" = "ios-glass",
) {
  const calls: string[] = [];
  useThemeKind(platform);
  if (platform === "android") onAndroid();
  const tree = draw(PendingMessage, {
    row: fixture.row,
    send: fixture.send,
    env: {
      replies: { targetOf: new Map() },
      senders: new Map(),
      ownId: "me",
      onRetry: () => calls.push("retry"),
    },
  });
  onIos();
  return { tree, calls };
}

test("a send on its way shows the clock and a sent one the check, with nothing under the bubble", () => {
  const sending = sends(pendingRow(1, "sending"));
  const sent = sends(pendingRow(2, "sent"));
  expect(glyphs(visible(sending.tree))).toEqual(["clock"]);
  expect(glyphs(visible(sent.tree))).toEqual(["check"]);
  expect(text(sending.tree)).toContain("send 1");
  for (const { tree } of [sending, sent]) {
    expect(text(tree)).not.toContain("Not sent");
    expect(text(tree)).not.toContain("Couldn't send");
  }
});

test("a send that did not go but can be tried again says 'Not sent ·' in red with a Retry button", () => {
  const { tree, calls } = sends(pendingRow(1, "not_sent", { retry: true }));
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
  const { tree } = sends(pendingRow(1, "not_sent"));
  expect(nodes(tree, "Pressable").some((node) => text(node) === "Retry")).toBe(
    false,
  );
  expect(text(tree)).toContain("Not sent");
  expect(text(tree)).not.toContain("Not sent ·");
});

test("a send that is permanently not sent shows the Failed icon and 'Couldn't send' in red, with no Retry", () => {
  const { tree } = sends(pendingRow(1, "failed"));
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
  const { tree } = sends(pendingRow(1, "unconfirmed"));
  const line = nodes(tree, "Text").find(
    (node) => text(node) === "Sent, not confirmed",
  )!;
  // Quietly: the secondary label, not the failure colour; and no warning glyph or button.
  expect(styleOf(line).color).toBe(env.theme.color.text.secondary);
  expect(glyphs(tree)).not.toContain("warning");
  expect(nodes(tree, "Pressable")).toHaveLength(0);
});

test("an attachment is named inside its bubble, and a send is never a message with a menu, reactions or a reply", () => {
  const { tree } = sends(
    pendingRow(1, "sending", { attachment: "Photo: lunch.jpg" }),
  );
  expect(text(tree)).toContain("Photo: lunch.jpg");
  expect(glyphs(tree)).toContain("photo");
  // It is the user's bubble on the right with its clock: no context menu, no swipe, no reaction row.
  expect(nodes(tree, "ContextPreview")).toHaveLength(0);
});

test("Retry is the kit's button: the platform's native button on each", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    const { tree } = sends(pendingRow(1, "not_sent", { retry: true }), kind);
    const button = pressable(tree, "Retry sending: send 1");
    // A native button of the platform, not a view drawn here.
    expect(String((button.props.native as Node).type), kind).toMatch(/Button/u);
  }
});

test("on Android the two suggestions are segments of one M3 Expressive list in the group", async () => {
  const { tree } = await group({}, "android");
  const [surface] = nodes(tree, "View");
  // The group: M3's large shape (the theme's inline card) on the incoming bubble's surface.
  expect(styleOf(surface!)).toMatchObject({
    borderRadius: env.theme.radius.inlineCard,
    backgroundColor: env.theme.color.surface.conversation.bubble,
  });
  const [list] = nodes(tree, "View").filter(
    (node) => node.props.accessibilityLabel === "Reply suggestions",
  );
  expect(styleOf(list!).gap).toBe(2);
  const boxes = nodes(tree, "View").filter(
    (node) =>
      styleOf(node).backgroundColor ===
      env.theme.color.surface.conversation.reply,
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
  // One suggestion alone is the whole group: concentric at both ends.
  const single = (await group({ suggestions: [OPTIONS[0]] }, "android")).tree;
  const [only] = nodes(single, "View").filter(
    (node) =>
      styleOf(node).backgroundColor ===
      env.theme.color.surface.conversation.reply,
  );
  expect(styleOf(only!)).toMatchObject({
    borderTopLeftRadius: outer,
    borderBottomLeftRadius: outer,
  });
});

test("the mark beside a message's time is one slot whatever it is: a send's clock and its echo's tick, double tick and read ticks measure the same, so the words never re-wrap when the clock becomes the check (C150)", async () => {
  const Ticks = await load("domain/conversation/Ticks.tsx", "Ticks");
  const widths = (["sending", "sent", "delivered", "read"] as const).map(
    (status) => {
      useThemeKind("ios-glass");
      const tree = draw(Ticks, { status });
      const [slot] = nodes(tree, "View");
      return styleOf(slot!).width;
    },
  );
  expect(typeof widths[0]).toBe("number");
  expect(new Set(widths).size).toBe(1);
});
