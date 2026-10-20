import { expect, test } from "bun:test";
import { chatWith, feature, rowsOf } from "./chats.support";
import { message } from "./read-model.support";
import {
  decorations,
  draw,
  mount,
  nodes,
  pressable,
  pressedStyle,
  styleOf,
  text,
  touchHeight,
  env,
  useThemeKind,
  type Node,
  logos,
  iconNames,
} from "./ui.support";

const ChatRow = await feature("chats/components/ChatRow.tsx", "ChatRow");
const { SHAPE_PATHS } =
  await import("../../../packages/client/messenger/src/ui/components/shapeArt");
const ChatList = await feature("chats/components/ChatList.tsx", "ChatList");

const NOW = Date.parse("2026-10-13T12:00:00Z");
const noop = () => undefined;

/** A direct chat and a group chat, the group's newest message from Wei Jie. */
const [mum, tans] = rowsOf([
  chatWith(1, 90, {
    title: "Mum",
    unreadCount: 2,
    lastEvent: message(90, { senderId: "mum", text: "Jom makan tonight?" }),
  }),
  chatWith(2, 80, {
    title: "Tan family",
    unreadCount: 5,
    kind: "group",
    lastSender: "Wei Jie",
    memberCount: 6,
    lastEvent: message(80, { senderId: "wei-jie", text: "明天几点到？" }),
  }),
]);

function row(
  chosen: typeof mum,
  props: r<Record<string, unknown>> = {},
): unknown {
  return draw(ChatRow, {
    row: chosen,
    now: NOW,
    disabled: false,
    onOpen: noop,
    avatar: null,
    accessory: null,
    ...props,
  });
}

/**
 * The row's button by the start of its label. VoiceOver reads an iOS row as
 * one element, so its label goes on with the newest message and its time.
 */
function rowButton(tree: unknown, start: string): Node {
  const found = nodes(tree, "Pressable").find((node) =>
    String(node.props.accessibilityLabel).startsWith(`${start}, `),
  );
  if (found === undefined) throw new Error(`No row labelled ${start}`);
  return found;
}

/** The row's text, after the avatar's initials: the name, the time and the preview. */
function lines(tree: unknown): Node[] {
  return nodes(tree, "Text").slice(1);
}

test("an iOS row is 76 pt: a 52 pt avatar with its network, a bold name, the time, the preview and the unread count, divided by a hairline from the text", () => {
  useThemeKind("ios-glass");
  const tree = row(tans);
  const button = rowButton(tree, "Tan family, WhatsApp, 5 unread");
  expect(String(button.props.accessibilityLabel)).toContain(
    "Wei Jie: 明天几点到？",
  );
  expect(styleOf(button)).toMatchObject({
    minHeight: 76,
    flexDirection: "row",
    paddingHorizontal: 16,
  });
  expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
  const [name, time, preview] = lines(tree);
  expect(text(name)).toBe("Tan family");
  expect(styleOf(name!)).toMatchObject({ fontSize: 17, fontWeight: "600" });
  // The day is written as the phone writes it (its own locale and calendar).
  expect(text(time)).toBe(
    new Intl.DateTimeFormat(undefined, {
      day: "numeric",
      month: "short",
    }).format(Date.parse(tans?.summary.lastEvent?.sentAt ?? "")),
  );
  expect(styleOf(time!).color).toBe(env.theme.tokens.primary);
  expect(text(preview)).toContain("明天几点到？");
  expect(styleOf(preview!)).toMatchObject({
    fontSize: 15,
    color: env.theme.tokens.mutedForeground,
  });
  // The unread count is the regular badge: a tint pill with white numerals.
  const badge = nodes(tree, "View").find(
    (node) =>
      styleOf(node).backgroundColor === env.theme.tokens.primary &&
      styleOf(node).height === 22,
  );
  expect(text(badge)).toBe("5");
  // The avatar: 52 pt, decoration, with the network badge past its corner.
  const avatar = nodes(tree, "View").find(
    (node) => styleOf(node).width === 52 && styleOf(node).height === 52,
  );
  expect(avatar?.props.accessible).toBe(false);
  expect(logos(tree)).toEqual(["whatsapp"]);
  // The separator starts under the text, at 80 pt.
  const separator = nodes(tree, "View").find(
    (node) =>
      styleOf(node).position === "absolute" && styleOf(node).height === 1,
  );
  expect(styleOf(separator!)).toMatchObject({
    left: 80,
    right: 0,
    bottom: 0,
    backgroundColor: env.theme.tokens.border,
  });
  expect(decorations(tree)).toEqual([]);
});

test("a pressed row shows the highlight token behind it on iOS, as a table cell does, and ripples on Android", () => {
  useThemeKind("ios-glass");
  const ios = rowButton(row(mum), "Mum, WhatsApp, 2 unread");
  expect(pressedStyle(ios)).toMatchObject({
    backgroundColor: env.theme.tokens.pressed,
  });
  // The row is not dimmed: its text stays at full strength under the highlight.
  expect(pressedStyle(ios).opacity).toBeUndefined();
  expect(styleOf(ios).backgroundColor).toBeUndefined();
  useThemeKind("android");
  const android = pressable(row(mum), "Mum, WhatsApp, 2 unread");
  expect(android.props.android_ripple).toMatchObject({
    color: env.theme.tokens.pressed,
  });
});

test("a read row's time is quiet, and an unread row's is tinted", () => {
  useThemeKind("ios-glass");
  const [read] = rowsOf([chatWith(1, 90, { unreadCount: 0 })]);
  const quiet = lines(row(read))[1];
  expect(styleOf(quiet!).color).toBe(env.theme.tokens.mutedForeground);
  // No count, no badge.
  expect(
    nodes(row(read), "View").filter((node) => styleOf(node).height === 22),
  ).toHaveLength(0);
  expect(styleOf(lines(row(mum))[1]!).color).toBe(env.theme.tokens.primary);
});

test("an Android row is M3 Expressive's chat list: full bleed, a 56 dp avatar 12 dp from the text, no divider, a grey bodyMedium preview, and an unread row reads stronger", () => {
  useThemeKind("android");
  const tree = row(mum);
  const button = pressable(tree, "Mum, WhatsApp, 2 unread");
  expect(styleOf(button)).toMatchObject({
    minHeight: 72,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: "center",
  });
  expect(
    nodes(tree, "View").filter(
      (node) =>
        styleOf(node).position === "absolute" && styleOf(node).height === 1,
    ),
  ).toHaveLength(0);
  const avatar = nodes(tree, "View").find(
    (node) => styleOf(node).width === 56 && styleOf(node).height === 56,
  );
  expect(avatar).toBeDefined();
  const [name, time, preview] = lines(tree);
  // titleMedium, emphasized while unread; the time is the list's trailing text, bodyMedium.
  expect(styleOf(name!)).toMatchObject({
    fontSize: 16,
    lineHeight: 24,
    fontWeight: "600",
  });
  expect(styleOf(time!)).toMatchObject({
    fontSize: 14,
    fontWeight: "600",
    color: "#171717",
  });
  // The preview is grey (onSurfaceVariant) at bodyMedium, unread or not (971ce8cd).
  expect(styleOf(preview!)).toMatchObject({ fontSize: 14, color: "#4A4A4A" });
  const [read] = rowsOf([chatWith(1, 90, { unreadCount: 0 })]);
  const [readName, readTime, readPreview] = lines(row(read));
  expect(styleOf(readName!).fontWeight).toBe("500");
  expect(styleOf(readTime!)).toMatchObject({
    fontWeight: "400",
    color: "#4A4A4A",
  });
  expect(styleOf(readPreview!).color).toBe("#4A4A4A");
  // A group's sender leads the preview in the same grey.
  const [, lead] = nodes(lines(row(tans))[2], "Text");
  expect(text(lead)).toBe("Wei Jie: ");
  expect(styleOf(lead!).color).toBe("#4A4A4A");
  expect(decorations(tree)).toEqual([]);
});

test("on Android a group chat's avatar is M3 Expressive's 4-sided cookie and a person's a circle; iOS avatars stay circles", () => {
  useThemeKind("android");
  // The shapes drawn, by name (the network badge's logo is artwork, not a shape).
  const shapes = (tree: unknown) =>
    nodes(tree, "Path").flatMap((node) =>
      Object.entries(SHAPE_PATHS)
        .filter(([, d]) => d === node.props.d)
        .map(([name]) => name),
    );
  // The group's initials sit on the cookie, drawn from Material's own geometry.
  expect(shapes(row(tans))).toEqual(["cookie4Sided"]);
  expect(shapes(row(mum))).toEqual([]);
  const circle = nodes(row(mum), "View").find(
    (node) => styleOf(node).borderRadius === 28,
  );
  expect(circle).toBeDefined();
  useThemeKind("ios-glass");
  expect(shapes(row(tans))).toEqual([]);
});

test("the row names the account when a network has several, and keeps a direct chat's lighter note", () => {
  useThemeKind("ios-glass");
  const [chosen] = rowsOf([
    chatWith(3, 40, {
      title: "+1 555-010-0006 ~Ben",
      titleNote: "~Ben",
      accountId: "ben-phone",
    }),
  ]);
  const labelled = { ...chosen!, accountLabel: "+60 12-345 6789" };
  const tree = row(labelled);
  expect(
    rowButton(tree, "+1 555-010-0006 ~Ben, WhatsApp, +60 12-345 6789"),
  ).toBeDefined();
  const name = lines(tree)[0];
  expect(text(name)).toBe("+1 555-010-0006 ~Ben · +60 12-345 6789");
  // The name line holds the name and, nested in it, the lighter parts.
  const notes = nodes(name, "Text").slice(1);
  expect(notes.map(text)).toEqual([" ~Ben", " · +60 12-345 6789"]);
  expect(styleOf(notes[0]!)).toMatchObject({
    fontWeight: "400",
    color: env.theme.tokens.mutedForeground,
  });
});

test("a chat with no title shows its id, and one with no message an honest preview", () => {
  useThemeKind("ios-glass");
  const [empty] = rowsOf([chatWith(2, 50, { title: null, lastEvent: null })]);
  const tree = row(empty);
  expect(text(lines(tree)[0])).toBe("chat-2");
  expect(text(lines(tree)[1])).toBe("");
  expect(text(lines(tree)[2])).toBe("No messages yet");
  expect(pressable(tree, "chat-2, WhatsApp")).toBeDefined();
});

test("the row opens its chat, takes its avatar with a photo from the list, and shows an accessory under it", () => {
  useThemeKind("ios-glass");
  const opened: unknown[] = [];
  const tree = row(mum, {
    onOpen: (chosen: unknown) => opened.push(chosen),
    avatar: { type: "View", props: { testID: "photo-avatar" } },
    accessory: { type: "View", props: { testID: "toggle" } },
  });
  (rowButton(tree, "Mum, WhatsApp, 2 unread").props.onPress as () => void)();
  expect(opened).toEqual([mum]);
  const ids = nodes(tree, "View").map((node) => node.props.testID);
  expect(ids).toContain("photo-avatar");
  expect(ids).toContain("toggle");
  // Without a photo avatar the row draws the initials itself.
  expect(text(row(mum))).toContain("M");
  // A disabled row (a paid group's chat chooser) opens nothing.
  const disabled = rowButton(
    row(mum, { disabled: true }),
    "Mum, WhatsApp, 2 unread",
  );
  expect(disabled.props.disabled).toBe(true);
});

test("a group chat's preview starts with who sent the newest message, as the read model names them; a direct chat's does not", () => {
  useThemeKind("ios-glass");
  const tree = row(tans);
  const [, , preview] = lines(tree);
  const [, lead] = nodes(preview, "Text");
  expect(text(lead)).toBe("Wei Jie: ");
  expect(styleOf(lead!).color).toBe(env.theme.tokens.foreground);
  expect(text(preview)).toBe("Wei Jie: 明天几点到？");
  // A direct chat's summary has no sender: the title already names the person.
  expect(text(lines(row(mum))[2])).toBe("Jom makan tonight?");
  // The user's own message and a chat without messages lead with nothing either.
  const [own, empty] = rowsOf([
    chatWith(3, 70, {
      title: "Office",
      kind: "group",
      lastSender: null,
      lastEvent: message(70, { senderId: "account", text: "On my way" }),
    }),
    chatWith(4, 60, { title: "New group", kind: "group", lastEvent: null }),
  ]);
  expect(text(lines(row(own))[2])).toBe("On my way");
  expect(text(lines(row(empty))[2])).toBe("No messages yet");
});

function list(props: r<Record<string, unknown>> = {}) {
  const loads: string[] = [];
  const tree = draw(ChatList, {
    rows: [mum, tans],
    now: NOW,
    hasMore: true,
    loadingMore: false,
    empty: "No chats on this phone yet.",
    reading: null,
    onRetry: () => loads.push("retry"),
    viewKey: "all",
    header: null,
    disabled: false,
    onOpen: noop,
    onLoadMore: () => loads.push("more"),
    ...props,
  });
  const [element] = nodes(tree, "FlashList");
  if (element === undefined) throw new Error("Expected a FlashList");
  return { element, loads, tree };
}

test("the list shows each chat full width, reads the next page at its end once, and offers a button for assistive technology", () => {
  useThemeKind("ios-glass");
  const { element, loads } = list();
  expect(element.props.data).toEqual([mum, tans]);
  const renderItem = element.props.renderItem as (info: unknown) => unknown;
  const first = draw((() => renderItem({ item: mum, index: 0 })) as never, {});
  expect(text(first)).toContain("Mum");
  (element.props.onEndReached as () => void)();
  expect(loads).toEqual(["more"]);
  const footer = draw((() => element.props.ListFooterComponent) as never, {});
  (pressable(footer, "More chats").props.onPress as () => void)();
  expect(loads).toEqual(["more", "more"]);
  expect(element.props.ItemSeparatorComponent).toBeUndefined();
});

test("the list keeps the last row clear of the home indicator and Android rows apart by space", () => {
  useThemeKind("ios-glass");
  expect(list({ bottomInset: 34 }).element.props.contentContainerStyle).toEqual(
    { paddingBottom: 34 },
  );
  useThemeKind("android");
  const android = list({ bottomInset: 24 }).element;
  const gap = android.props.ItemSeparatorComponent as () => unknown;
  expect(styleOf(draw(gap as never, {}) as Node)).toMatchObject({ height: 4 });
  // The first row sits 8 dp under the Space tabs (b30f60e5).
  expect(android.props.contentContainerStyle).toEqual({
    paddingTop: 8,
    paddingBottom: 24,
  });
});

test("on Android the first read waits with M3 Expressive's loading indicator, and an empty list shows its hero glyph in the 12-sided cookie", () => {
  useThemeKind("android");
  const pending = empty({ reading: "reading", hasMore: true });
  // The indicator that morphs through Material's shapes, named for a screen reader; the words are for the eye.
  const indicator = nodes(pending, "View").find(
    (node) => node.props.accessibilityRole === "progressbar",
  );
  expect(indicator?.props.accessibilityLabel).toBe("Reading chats…");
  expect(nodes(pending, "LoadingIndicator")).toHaveLength(1);
  expect(nodes(pending, "CircularProgress")).toHaveLength(0);
  expect(text(pending)).toContain("Reading chats…");
  const done = empty({ hasMore: false });
  expect(text(done)).toBe("No chats on this phone yet.");
  const hero = nodes(done, "Path").map((node) => node.props.d);
  expect(hero).toEqual([SHAPE_PATHS.cookie12Sided]);
  expect(iconNames(done)).toEqual(["chats"]);
});

test("a list at its end stops reading and says what is empty; one still loading says so", () => {
  useThemeKind("ios-glass");
  const done = list({ hasMore: false, rows: [] });
  expect(done.element.props.onEndReached).toBeUndefined();
  expect(
    draw((() => done.element.props.ListFooterComponent) as never, {}),
  ).toBeNull();
  expect(
    text(draw((() => done.element.props.ListEmptyComponent) as never, {})),
  ).toBe("No chats on this phone yet.");
  const loading = list({ loadingMore: true });
  expect(loading.element.props.onEndReached).toBeUndefined();
  const loadingFooter = draw(
    (() => loading.element.props.ListFooterComponent) as never,
    {},
  );
  expect(text(loadingFooter)).toBe("Loading more chats…");
  // The same activity indicator, at the footer's quieter type size.
  expect(nodes(loadingFooter, "ProgressView")).toHaveLength(1);
  expect(styleOf(nodes(loadingFooter, "Text")[0]!).fontSize).toBe(13);
});

const empty = (props: r<Record<string, unknown>>) =>
  draw(
    (() =>
      list({ rows: [], ...props }).element.props.ListEmptyComponent) as never,
    {},
  );
const footer = (props: r<Record<string, unknown>>) =>
  draw(
    (() =>
      list({ rows: [], ...props }).element.props.ListFooterComponent) as never,
    {},
  );

test("with no rows the list says it is reading whenever chats are still being read, so More chats never shows over a blank list", () => {
  useThemeKind("ios-glass");
  // The first read is pending: it says so, with the system's activity indicator, and there is nothing to ask for yet.
  const pending = empty({ reading: "reading", hasMore: true });
  expect(text(pending)).toBe("Reading chats…");
  expect(nodes(pending, "ProgressView")).toHaveLength(1);
  expect(
    nodes(pending, "View").find(
      (node) => node.props.accessibilityRole === "progressbar",
    )?.props.accessibilityLabel,
  ).toBe("Reading chats…");
  expect(footer({ reading: "reading", hasMore: true })).toBeNull();
  // The first pages are in, but the rows wait for more: the same words, and the button for assistive technology stays.
  expect(text(empty({ hasMore: true }))).toBe("Reading chats…");
  expect(
    pressable(footer({ hasMore: true }), "More chats").props.accessibilityRole,
  ).toBe("button");
  // Only once nothing is being read does it say why the list is empty, in plain words.
  const done = empty({ hasMore: false });
  expect(text(done)).toBe("No chats on this phone yet.");
  expect(nodes(done, "ProgressView")).toHaveLength(0);
  expect(
    text(empty({ hasMore: false, empty: "Checking this Space's chats…" })),
  ).toBe("Checking this Space's chats…");
});

test("a first read past its budget says why and offers a native Try again that asks again", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = empty({
    reading: "overdue",
    hasMore: true,
    onRetry: () => calls.push("retry"),
  });
  expect(text(tree)).toContain(
    "Reading your chats from this phone is taking longer than it should.",
  );
  const retry = pressable(tree, "Try again");
  // A native text button, not a drawn stand-in.
  expect(retry.props.native).toBeDefined();
  (retry.props.onPress as () => void)();
  expect(calls).toEqual(["retry"]);
  // The page's other button has nothing to offer while the first read is outstanding.
  expect(footer({ reading: "overdue", hasMore: true })).toBeNull();
  // The same on Android, as a Material text button.
  useThemeKind("android");
  expect(
    pressable(empty({ reading: "overdue" }), "Try again").props.native,
  ).toBeDefined();
});

test("the list starts the rows below the native bar, and Android returns to the top when another view is chosen", () => {
  useThemeKind("ios-glass");
  expect(list().element.props.contentInsetAdjustmentBehavior).toBe("automatic");
  const jumps: unknown[] = [];
  const handle = { scrollToOffset: (to: unknown) => jumps.push(to) };
  for (const kind of ["android", "ios-glass"] as const) {
    useThemeKind(kind);
    jumps.length = 0;
    const shown = mount(ChatList, {
      rows: [mum],
      now: NOW,
      hasMore: false,
      loadingMore: false,
      empty: "",
      reading: null,
      onRetry: noop,
      viewKey: "all",
      header: null,
      disabled: false,
      onOpen: noop,
      onLoadMore: noop,
    });
    const ref = (nodes(shown.tree, "FlashList")[0]!.props.ref ?? {}) as {
      current: unknown;
    };
    ref.current = handle;
    shown.flush();
    jumps.length = 0;
    shown.update({
      rows: [mum],
      now: NOW,
      hasMore: false,
      loadingMore: false,
      empty: "",
      reading: null,
      onRetry: noop,
      viewKey: "group:g-family",
      header: null,
      disabled: false,
      onOpen: noop,
      onLoadMore: noop,
    });
    shown.flush();
    // iOS keeps its offset, which already counts the large title's inset.
    expect(jumps).toEqual(
      kind === "android" ? [{ offset: 0, animated: false }] : [],
    );
  }
});

test("the list hands its scroll events to the list, so photo reads wait for it to settle", () => {
  useThemeKind("ios-glass");
  const scroll = {
    onScrollBeginDrag: noop,
    onScrollEndDrag: noop,
    onMomentumScrollBegin: noop,
    onMomentumScrollEnd: noop,
  };
  const { element } = list({ scroll });
  expect(element.props.onScrollBeginDrag).toBe(scroll.onScrollBeginDrag);
  expect(element.props.onMomentumScrollEnd).toBe(scroll.onMomentumScrollEnd);
});
