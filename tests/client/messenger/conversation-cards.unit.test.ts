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
} from "./conversation.support";
import { onAndroid, onIos } from "./native-conversation.support";
import { createElement, modifiersOf, pressedStyle } from "./ui.support";
import { option } from "./suggestion-options.support";
import { TOKENS } from "../../../packages/client/messenger/src/ui/theme/tokens";

const InlineGroup = await loadSource(
  "features/conversation/components/InlineGroup.tsx",
  "InlineGroup",
);
const MemoriesSheetView = await loadSource(
  "features/conversation/components/MemoriesSheetView.tsx",
  "MemoriesSheetView",
);
const SendRows = await loadSource(
  "features/conversation/components/SendRows.tsx",
  "SendRows",
);

// The inline group (C137), the message memories sheet (C137), and the user's
// own sends with their U05 marks.

const OPTIONS = [
  "I can pick her up, I'll leave at 10:30",
  "Can't make 11, can someone else go? I can do 12:30",
  "Which clinic ah? Send me the location",
];
const SUGGESTED = OPTIONS.map((text) => option(text));

function group(
  overrides: r<Record<string, unknown>> = {},
  kind: "ios" | "android" = "ios",
) {
  const calls: string[] = [];
  const props = {
    bubble: createElement("View", { testID: "bubble" }),
    replied: null,
    view: { kind: "options", options: SUGGESTED },
    canSend: true,
    onFill: (value: string) => calls.push(`fill:${value}`),
    onSend: (value: string) => calls.push(`send:${value}`),
    onMore: () => calls.push("more"),
    onRetry: () => calls.push("retry"),
    ...overrides,
  };
  useThemeKind(kind);
  if (kind === "android") onAndroid();
  else onIos();
  return { tree: draw(InlineGroup, props), calls };
}

const testIds = (tree: unknown) =>
  nodes(tree, "View").flatMap((node) =>
    typeof node.props.testID === "string" ? [node.props.testID] : [],
  );

test("the group is one surface holding the message's bubble at its top and its suggestions under it, with no caption and no sparkle", () => {
  const { tree } = group();
  const [surface] = nodes(tree, "View");
  // The incoming bubble's own surface, as wide as a bubble may be, at the incoming side.
  expect(styleOf(surface!)).toMatchObject({
    width: "78%",
    alignSelf: "flex-start",
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: env.theme.tokens.bubbleIn,
  });
  expect(surface?.props.testID).toBe("inline-suggestions");
  expect(testIds(tree)[1]).toBe("bubble");
  expect(text(tree)).not.toContain("Suggested");
  expect(glyphs(tree)).not.toContain("memory");
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  // The third suggestion is the sheet's.
  expect(text(tree)).not.toContain(OPTIONS[2]);
});

test("the first suggestion's text fills the composer, and its send button, the platform's send symbol, sends it", () => {
  const { tree, calls } = group();
  const first = labelled(tree, OPTIONS[0]!)[0]!;
  expect(first.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityHint: "Puts this reply in the message field",
  });
  call(first, "onPress");
  const send = labelled(tree, "Send this reply")[0]!;
  expect(send.props.testID).toBe("suggestion-send");
  expect(glyphs(send)).toEqual(["send"]);
  expect(styleOf(send)).toMatchObject({ width: 44, height: 44 });
  call(send, "onPress");
  expect(calls).toEqual([`fill:${OPTIONS[0]}`, `send:${OPTIONS[0]}`]);
});

test("the send button is off while the composer holds another draft or the chat does not send from here", () => {
  const { tree, calls } = group({ canSend: false });
  const send = labelled(tree, "Send this reply")[0]!;
  expect(send.props.disabled).toBe(true);
  expect(send.props.accessibilityState).toEqual({ disabled: true });
  // Its text still fills the composer.
  call(labelled(tree, OPTIONS[0]!)[0]!, "onPress");
  expect(calls).toEqual([`fill:${OPTIONS[0]}`]);
});

test("the second suggestion is the same item as the first, fading out under a native gradient into the group, and opens the reply sheet", () => {
  const { tree, calls } = group();
  const more = labelled(tree, "Show more reply suggestions")[0]!;
  expect(text(more)).toBe(OPTIONS[1]!);
  call(more, "onPress");
  expect(calls).toEqual(["more"]);
  // Both items share the box: the same fill, corners and type.
  const boxes = nodes(tree, "View").filter(
    (node) => styleOf(node).backgroundColor === env.theme.tokens.accent,
  );
  expect(boxes).toHaveLength(2);
  for (const box of boxes)
    expect(styleOf(box)).toMatchObject({
      borderRadius: 14,
      overflow: "hidden",
    });
  const lines = nodes(tree, "Text").filter(
    (node) => node.props.numberOfLines === 3,
  );
  expect(lines.map((line) => text(line))).toEqual([OPTIONS[0]!, OPTIONS[1]!]);
  // The second is cut and fades: clear at its top to the group's own surface at its bottom, a native vector gradient.
  expect(styleOf(boxes[1]!).maxHeight).toBe(40);
  const [fade] = nodes(boxes[1], "Svg");
  expect(fade?.props).toMatchObject({
    pointerEvents: "none",
    accessibilityElementsHidden: true,
    preserveAspectRatio: "none",
  });
  // iOS: the token's plain value in this appearance, which the vector renderer can draw (a dynamic colour it cannot).
  const surface = TOKENS.bubbleIn.ios[env.theme.scheme];
  const stops = nodes(fade, "Stop").map((stop) => stop.props);
  expect(stops).toEqual([
    { offset: "0", stopColor: surface, stopOpacity: 0 },
    { offset: "0.85", stopColor: surface, stopOpacity: 1 },
  ]);
  expect(nodes(fade, "Path")[0]?.props.fill).toBe("url(#fade)");
  // Only the second item fades.
  expect(nodes(boxes[0], "Svg")).toHaveLength(0);
});

test("the items have press feedback: iOS highlights a pressed one, Android ripples", () => {
  const { tree } = group();
  for (const label of [OPTIONS[0]!, "Show more reply suggestions"])
    expect(pressedStyle(labelled(tree, label)[0]!), label).toMatchObject({
      backgroundColor: env.theme.tokens.pressed,
    });
  const android = group({}, "android");
  for (const label of [OPTIONS[0]!, "Show more reply suggestions"])
    expect(
      labelled(android.tree, label)[0]?.props.android_ripple,
      label,
    ).toBeDefined();
  onIos();
});

test("a real reply comes first, after the message, as '<Name> already replied' with its quote", () => {
  const { tree } = group({
    replied: { name: "Daniel", text: "I'm near there, I can go" },
  });
  const body = text(tree);
  expect(body.indexOf("Daniel already replied")).toBeGreaterThanOrEqual(0);
  expect(body.indexOf("Daniel already replied")).toBeLessThan(
    body.indexOf(OPTIONS[0]!),
  );
  expect(body).toContain("I'm near there, I can go");
  expect(glyphs(tree)[0]).toBe("reply");
  // Without a real reply there is no such row: nothing is inferred.
  expect(text(group().tree)).not.toContain("already replied");
});

test("while there are no suggestions the group says why in the first item's place, with Try again where it helps", () => {
  expect(text(group({ view: { kind: "loading" } }).tree)).toContain(
    "Reading suggestions…",
  );
  expect(text(group({ view: { kind: "generating" } }).tree)).toContain(
    "Preparing suggestions…",
  );
  const failed = group({
    view: {
      kind: "unavailable",
      text: "Suggestions are not ready. Try again",
      retry: true,
    },
  });
  const retry = nodes(failed.tree, "Pressable").find((node) =>
    text(node).includes("Try again"),
  )!;
  call(retry, "onPress");
  expect(failed.calls).toEqual(["retry"]);
  // One suggestion: nothing fades, and nothing opens the sheet from the group.
  const one = group({ view: { kind: "options", options: [SUGGESTED[0]!] } });
  expect(labelled(one.tree, "Show more reply suggestions")).toHaveLength(0);
  expect(labelled(one.tree, "Send this reply")).toHaveLength(1);
});

const entries = [
  {
    id: "a",
    text: "Clinic visit for Ah Ma at 11",
    owner: "yours",
    ownerId: null,
  },
  { id: "b", text: "Mei likes tea", owner: "shared", ownerId: "user-mei" },
];

function sheet(
  count: number,
  list: readonly unknown[] | null = entries,
  kind: "ios" | "android" = "ios",
) {
  const calls: string[] = [];
  useThemeKind(kind);
  if (kind === "android") onAndroid();
  else onIos();
  const tree = draw(MemoriesSheetView, {
    entries: list,
    count,
    onClose: () => calls.push("close"),
    onOpenMemory: (id: string) => calls.push(`memory:${id}`),
    onViewAll: () => calls.push("all"),
  });
  return { tree, calls };
}

test("on iOS a message's memories open in the standard system sheet: half height with its grabber, the title centred in its bar, Close at the leading side, and the system closing it is reported", () => {
  const { tree, calls } = sheet(1, entries.slice(0, 1));
  const [bottom] = nodes(tree, "SwiftBottomSheet");
  expect(bottom?.props.isPresented).toBe(true);
  const [presented] = nodes(tree, "SwiftGroup");
  expect(modifiersOf(presented!)).toEqual([
    { $type: "presentationDetents", detents: ["medium", "large"] },
    { $type: "presentationDragIndicator", visibility: "visible" },
  ]);
  // The sheet's own bar: the inline title, which the system centres, over the inset grouped list.
  const [bar] = nodes(nodes(presented, "NavigationStack")[0], "SwiftToolbar");
  expect(modifiersOf(bar!)).toEqual([
    { $type: "navigationTitle", title: "Memories" },
    { $type: "navigationBarTitleDisplayMode", displayMode: "inline" },
  ]);
  expect(nodes(bar, "Form")).toHaveLength(1);
  expect(nodes(bar, "Section")[0]?.props.header).toBeUndefined();
  const [item] = nodes(bar, "ToolbarItem");
  expect(item?.props.placement).toBe("topBarLeading");
  const [close] = nodes(item, "SwiftButton");
  expect(close?.props.role).toBe("close");
  call(close!, "onPress");
  call(bottom!, "onIsPresentedChange", false);
  expect(calls).toEqual(["close", "close"]);
  // Closed, it is not presented.
  expect(
    nodes(sheet(1, null).tree, "SwiftBottomSheet")[0]?.props.isPresented,
  ).toBe(false);
});

test("the sheet lists each memory with its owner, to three lines, and a View all row when the message has more", () => {
  const { tree, calls } = sheet(5);
  const rows = nodes(nodes(tree, "Section")[0], "SwiftButton");
  expect(rows).toHaveLength(3);
  expect(text(rows[0])).toBe("Clinic visit for Ah Ma at 11Yours");
  expect(text(rows[1])).toBe("Mei likes tea" + "Shared");
  const words = nodes(rows[0], "SwiftText")[0]!;
  expect(modifiersOf(words).find((m) => m.$type === "lineLimit")?.limit).toBe(
    3,
  );
  expect(rows[2]?.props).toMatchObject({
    label: "View all message memories…",
    systemImage: "chevron.forward",
  });
  call(rows[1]!, "onPress");
  call(rows[2]!, "onPress");
  expect(calls).toEqual(["memory:b", "all"]);
  expect(nodes(nodes(sheet(2).tree, "Section")[0], "SwiftButton")).toHaveLength(
    2,
  );
});

test("on Android the memories open in Material 3's modal bottom sheet, with its drag handle, as one M3 Expressive segmented list group", () => {
  const { tree, calls } = sheet(5, entries, "android");
  const [bottom] = nodes(tree, "ModalBottomSheet");
  // The default drag handle is Material's own: no custom one replaces it.
  expect(bottom?.props.showDragHandle).toBeUndefined();
  expect(bottom?.props.containerColor).toBe(env.theme.tokens.popover);
  call(bottom!, "onDismissRequest");
  // The title in titleLarge, then the group inside the 16 dp margins, its segments 2 dp apart.
  const [column] = nodes(tree, "Column");
  expect(column?.props.verticalArrangement).toEqual({ spacedBy: 2 });
  expect(modifiersOf(column!)[0]).toMatchObject({ start: 16, end: 16 });
  const title = nodes(column, "ComposeText")[0];
  expect(text(title)).toBe("Memories");
  expect(title?.props.style).toEqual({ typography: "titleLarge" });
  const items = nodes(tree, "ListItem");
  expect(items.map((item) => text(item))).toEqual([
    "Clinic visit for Ah Ma at 11Yours",
    "Mei likes tea" + "Shared",
    "View all message memories…",
  ]);
  // Each a surfaceContainer segment: large outside the group, extra small between.
  const corners = items.map(
    (item) =>
      (
        modifiersOf(item).find((m) => m.$type === "clip")?.shape as {
          corners: Record<string, number>;
        }
      ).corners,
  );
  expect(corners).toEqual([
    { topStart: 16, topEnd: 16, bottomStart: 4, bottomEnd: 4 },
    { topStart: 4, topEnd: 4, bottomStart: 4, bottomEnd: 4 },
    { topStart: 4, topEnd: 4, bottomStart: 16, bottomEnd: 16 },
  ]);
  for (const item of items)
    expect(modifiersOf(item).find((m) => m.$type === "background")?.color).toBe(
      env.theme.tokens.card,
    );
  for (const item of items)
    (
      modifiersOf(item).find((m) => m.$type === "clickable")
        ?.eventListener as () => void
    )();
  expect(calls).toEqual(["close", "memory:a", "memory:b", "all"]);
  // Closed, there is no sheet.
  expect(
    nodes(sheet(1, null, "android").tree, "ModalBottomSheet"),
  ).toHaveLength(0);
  onIos();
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
    env.theme.tokens.failure,
  );
  const texts = nodes(tree, "Text").map((node) => text(node));
  expect(texts).toContain("Not sent ·");
  const notSent = nodes(tree, "Text").find(
    (node) => text(node) === "Not sent ·",
  )!;
  expect(styleOf(notSent).color).toBe(env.theme.tokens.failure);
  const retry = nodes(tree, "Pressable").find(
    (node) => text(node) === "Retry",
  )!;
  expect(retry.props.accessibilityLabel).toBe("Retry sending: send 1");
  call(retry, "onPress");
  expect(calls).toEqual(["retry"]);
  // Its touch area is at least 44 pt wide and 44 pt tall.
  const slop = retry.props.hitSlop as { top: number; left: number };
  expect(24 + slop.top * 2).toBeGreaterThanOrEqual(44);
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
  expect(styleOf(line).color).toBe(env.theme.tokens.failure);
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
  expect(styleOf(line).color).not.toBe(env.theme.tokens.failure);
  expect(nodes(tree, "Pressable")).toHaveLength(1);
});

test("an attachment is named inside its bubble, and older sends can be read on request", () => {
  const withPhoto = sends([
    record(1, "sending", { attachment: "Photo: lunch.jpg" }),
  ]);
  expect(text(withPhoto.tree)).toContain("Photo: lunch.jpg");
  expect(glyphs(withPhoto.tree)).toContain("photo");
  const older = sends([], { hasOlder: true });
  const button = nodes(older.tree, "Pressable")[0]!;
  expect(text(button)).toBe("Older sent messages");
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

test("Retry and Older sent messages have press feedback and a full touch target", () => {
  const retrying = sends([record(1, "not_sent", { retry: true })]);
  const retry = nodes(retrying.tree, "Pressable").find((node) =>
    text(node).includes("Retry"),
  )!;
  expect(pressedStyle(retry)).toMatchObject({ opacity: 0.6 });
  // The 24 pt line's slop brings its target to 44 pt high.
  expect(
    (retry.props.hitSlop as { top: number; bottom: number }).top * 2 + 24,
  ).toBeGreaterThanOrEqual(44);
  const older = nodes(sends([], { hasOlder: true }).tree, "Pressable")[0]!;
  expect(pressedStyle(older)).toMatchObject({ opacity: 0.6 });
  expect(styleOf(older).minHeight).toBe(44);
  onAndroid();
  useThemeKind("android");
  const android = nodes(
    draw(SendRows, {
      rows: [],
      hasOlder: true,
      onLoadOlder: () => undefined,
      onRetry: () => undefined,
    }),
    "Pressable",
  )[0]!;
  expect(android.props.android_ripple).toBeDefined();
  expect(styleOf(android).minHeight).toBe(48);
  onIos();
});

test("on Android the two suggestions are segments of one M3 Expressive list in the group, and the first sends from M3's 40 dp filled icon button", () => {
  const { tree } = group({}, "android");
  const [surface] = nodes(tree, "View");
  // The group: M3's large shape (16) on the incoming bubble's surface.
  expect(styleOf(surface!)).toMatchObject({
    borderRadius: 16,
    backgroundColor: env.theme.tokens.bubbleIn,
  });
  const [list] = nodes(tree, "View").filter(
    (node) => node.props.accessibilityLabel === "Reply suggestions",
  );
  expect(styleOf(list!).gap).toBe(2);
  const boxes = nodes(tree, "View").filter(
    (node) => styleOf(node).backgroundColor === env.theme.tokens.accent,
  );
  // Concentric with the group outside (16 less the 6 inset), extra small where they meet.
  expect(boxes.map((box) => styleOf(box))).toEqual([
    expect.objectContaining({
      borderTopLeftRadius: 10,
      borderBottomLeftRadius: 4,
    }),
    expect.objectContaining({
      borderTopLeftRadius: 4,
      borderBottomLeftRadius: 10,
    }),
  ]);
  const send = labelled(tree, "Send this reply")[0]!;
  expect(styleOf(send)).toMatchObject({ width: 48, height: 48 });
  const disc = nodes(send, "View").find(
    (node) => styleOf(node).backgroundColor === env.theme.tokens.primary,
  );
  expect(styleOf(disc!)).toMatchObject({
    width: 40,
    height: 40,
    borderRadius: 20,
  });
  // One suggestion alone is the whole group: concentric at both ends.
  const single = group(
    { view: { kind: "options", options: [SUGGESTED[0]] } },
    "android",
  ).tree;
  const [only] = nodes(single, "View").filter(
    (node) => styleOf(node).backgroundColor === env.theme.tokens.accent,
  );
  expect(styleOf(only!)).toMatchObject({
    borderTopLeftRadius: 10,
    borderBottomLeftRadius: 10,
  });
  onIos();
});
