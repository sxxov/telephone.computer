import { expect, test } from "bun:test";
import {
  bubbleFixture,
  bubbleSurface,
  call,
  glyphs,
  labelled,
  loadSource,
  nodes,
  symbols,
  styleOf,
  text,
  env,
  useThemeKind,
  draw,
  type Node,
} from "./conversation.support";
import { onAndroid, onIos } from "./native-conversation.support";
import { visible } from "./ui-nodes.support";
import { createElement, load, mount } from "./ui.support";
import { bubbleBudget } from "../../../packages/client/messenger/src/ui/domain/conversation/budget";
import { reactionsViewId } from "../../../packages/client/messenger/src/features/conversation/view-ids";

const Bubble = await loadSource(
  "features/conversation/components/Bubble.tsx",
  "Bubble",
);
const MessageRow = await load(
  "domain/conversation/MessageRow.tsx",
  "MessageRow",
);
const MessageMedia = await loadSource(
  "features/conversation/components/MessageMedia.tsx",
  "MessageMedia",
);
const Sparkle = await load("domain/conversation/Sparkle.tsx", "Sparkle");
const InlineSuggestions = await load(
  "domain/conversation/InlineSuggestions.tsx",
  "InlineSuggestions",
);
const useBubbleWidth = (await load(
  "domain/conversation/bubbleBudget.ts",
  "useBubbleWidth",
)) as unknown as (indented: boolean, group?: boolean) => number | undefined;

// A message's bubble (ui.md 3.2): colours, concentric corners, the sender's
// name, the memory sparkle inside it, the photo and its time pill.

const incoming = { name: { text: "Mum", note: null } };

/** A bubble as a person sees it. */
const drawn = (props: r<Record<string, unknown>>) =>
  visible(draw(Bubble, props)) as Node;

test("incoming bubbles are the raised surface and the user's own the accent's mine role (a grey step in dark, C144), 9 by 13 inside, at most 78% wide", () => {
  useThemeKind("ios-glass");
  const theirs = drawn({
    view: bubbleFixture(),
    media: null,
    sparkle: null,
  });
  // Incoming: the screen's raised step, lighter than the page (§0 R-1).
  expect(styleOf(bubbleSurface(theirs))).toMatchObject({
    backgroundColor: env.theme.color.surface.conversation.bubble,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderTopLeftRadius: 18,
    borderBottomLeftRadius: 6,
  });
  expect(nodes(theirs, "View")[0]?.props.style).toEqual({ maxWidth: "78%" });
  const mine = drawn({
    view: bubbleFixture({ mine: true, status: "sent" }),
    media: null,
    sparkle: null,
  });
  expect(styleOf(bubbleSurface(mine)).backgroundColor).toBe(
    env.theme.color.accent.mine,
  );
  // The words are drawn by the kit's text in the colour that reads on it.
  expect(styleOf(nodes(mine, "Text")[0]!).color).toBe(
    env.theme.color.text.onMine,
  );
  expect(styleOf(nodes(theirs, "Text")[0]!).color).toBe(
    env.theme.color.text.primary,
  );
  // Android draws the same two roles: raised for incoming, the accent fill for the user's own.
  useThemeKind("android");
  const android = drawn({
    view: bubbleFixture(),
    media: null,
    sparkle: null,
  });
  expect(styleOf(bubbleSurface(android)).backgroundColor).toBe(
    env.theme.color.surface.conversation.bubble,
  );
  const androidMine = drawn({
    view: bubbleFixture({ mine: true, status: "sent" }),
    media: null,
    sparkle: null,
  });
  expect(styleOf(bubbleSurface(androidMine)).backgroundColor).toBe(
    env.theme.color.accent.fill,
  );
  // Dark appearance keeps the incoming bubble lighter than the page it sits on.
  useThemeKind("ios-dark");
  const dark = drawn({
    view: bubbleFixture(),
    media: null,
    sparkle: null,
  });
  expect(styleOf(bubbleSurface(dark)).backgroundColor).toBe(
    env.theme.color.surface.conversation.bubble,
  );
  expect(env.theme.color.surface.conversation.bubble).not.toBe(
    env.theme.color.surface.screen.base,
  );
});

test("a bubble's corners come from its place in the run", () => {
  useThemeKind("ios-glass");
  const middle = drawn({
    view: bubbleFixture({
      mine: true,
      corners: { topLeft: 18, topRight: 6, bottomRight: 6, bottomLeft: 18 },
    }),
    media: null,
    sparkle: null,
  });
  expect(styleOf(bubbleSurface(middle))).toMatchObject({
    borderTopLeftRadius: 18,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    borderBottomLeftRadius: 18,
  });
});

test("the time sits at the bottom-right, with the clock while sending and the check once sent", () => {
  useThemeKind("ios-glass");
  const row = (status: string | null) =>
    drawn({
      view: bubbleFixture({ mine: true, status }),
      media: null,
      sparkle: null,
    });
  expect(text(row("sent"))).toContain("08:44");
  expect(glyphs(row("sent"))).toEqual(["check"]);
  expect(glyphs(row("sending"))).toEqual(["clock"]);
  expect(glyphs(row(null))).toEqual([]);
  const edited = drawn({
    view: bubbleFixture({ edited: true }),
    media: null,
    sparkle: null,
  });
  expect(text(edited)).toContain("edited 08:44");
});

test("the user's own message shows WhatsApp's ticks: one sent, two delivered, two at full strength once read", () => {
  useThemeKind("ios-glass");
  const row = (status: string) =>
    drawn({
      view: bubbleFixture({ mine: true, status }),
      media: null,
      sparkle: null,
    });
  expect(glyphs(row("sent"))).toEqual(["check"]);
  expect(glyphs(row("delivered"))).toEqual(["check", "check"]);
  expect(glyphs(row("read"))).toEqual(["check", "check"]);
  // Read is told apart from delivered by strength, not by a hue the bubble's fill would hide.
  const opacityOf = (status: string) =>
    nodes(row(status), "View")
      .map((node) => styleOf(node).opacity)
      .filter((opacity) => opacity !== undefined);
  expect(opacityOf("delivered")).toEqual([0.62]);
  expect(opacityOf("read")).toEqual([1]);
});

test("in a group the sender's name is above the first bubble of a run, in the secondary label", () => {
  useThemeKind("ios-glass");
  const tree = drawn({
    view: bubbleFixture(incoming),
    media: null,
    sparkle: null,
  });
  const name = nodes(tree, "Text")[0]!;
  expect(text(name)).toBe("Mum");
  // The caption role, strong.
  expect(styleOf(name)).toMatchObject({
    fontSize: env.theme.textStyle.caption.rn.fontSize,
  });
  // Avatars are neutral (C135), so the name has no colour of its own.
  expect(styleOf(name).color).toBe(env.theme.color.text.secondary);
  const noted = drawn({
    view: bubbleFixture({
      name: { text: "+1 555-010-0006 ~Ben", note: "~Ben" },
    }),
    media: null,
    sparkle: null,
  });
  expect(nodes(noted, "Text").map((node) => text(node))).toEqual([
    "+1 555-010-0006",
    "~Ben",
    "Lunch at 12, bring the durian",
    "08:44",
  ]);
});

test("a reply shows its quote with a 3 pt bar in the secondary label, and an unreachable one says so", () => {
  useThemeKind("ios-glass");
  const quoted = drawn({
    view: bubbleFixture({
      quote: { kind: "quote", sender: "Wei Jie", text: "Which clinic?" },
    }),
    media: null,
    sparkle: null,
  });
  expect(text(quoted)).toContain("Wei JieWhich clinic?");
  const bar = nodes(quoted, "View").find((node) => styleOf(node).width === 3);
  expect(styleOf(bar!).backgroundColor).toBe(env.theme.color.text.secondary);
  const box = nodes(quoted, "View").find(
    (node) =>
      styleOf(node).backgroundColor ===
      env.theme.color.surface.conversation.reply,
  );
  expect(box).toBeDefined();
  const earlier = drawn({
    view: bubbleFixture({ quote: { kind: "earlier" } }),
    media: null,
    sparkle: null,
  });
  expect(text(earlier)).toContain("Reply to an earlier message");
});

test("a short bubble whose memory arrives after it was drawn gains the sparkle's line on one spring, not in one frame; one drawn with its memory never moves (LT-1)", () => {
  useThemeKind("ios-glass");
  const sparkle = createElement(Sparkle, {
    count: 1,
    onPress: () => undefined,
  });
  const props = (known: boolean) => ({
    view: bubbleFixture(),
    media: null,
    sparkle: known ? sparkle : null,
    sparkleLate: !known,
  });
  // The line the words' last row leaves for the sparkle, as the bubble's own length: an Animated value, from its first frame.
  const line = (tree: unknown) =>
    nodes(tree, "Animated.View")
      .map((node) => styleOf(node).paddingTop as { value: number } | undefined)
      .find((value) => value !== undefined);
  env.native.motion.length = 0;
  const known = mount(Bubble, props(true));
  known.flush();
  expect(line(known.tree)?.value).toBeGreaterThan(0);
  expect(env.native.motion.filter((step) => step.startsWith("spring"))).toEqual(
    [],
  );
  known.unmount();
  const late = mount(Bubble, props(false));
  late.flush();
  expect(line(late.tree)?.value).toBe(0);
  late.update(props(true));
  // The frame the sparkle arrives in is still the old height; the spring then carries it to the line's.
  expect(line(late.tree)?.value).toBe(0);
  late.flush();
  const springs = env.native.motion.filter((step) => step.startsWith("spring"));
  expect(springs).toHaveLength(1);
  expect(springs[0]).toBe(`spring ${String(line(late.tree)?.value)} js`);
  expect(line(late.tree)?.value).toBeGreaterThan(0);
  late.unmount();
});

test("the memory sparkle sits inside the bubble's top-right corner and takes no room from the words, so its arrival changes no line (V9): one memory one sparkle, several two", () => {
  useThemeKind("ios-glass");
  const withSparkle = (count: number, view = bubbleFixture(incoming)) =>
    drawn({
      view,
      media: null,
      sparkle: createElement(Sparkle, { count, onPress: () => undefined }),
    });
  const one = withSparkle(1);
  const two = withSparkle(2);
  expect(symbols(one, "memory")).toHaveLength(1);
  expect(symbols(two, "memory")).toHaveLength(2);
  // Nothing sits outside the bubble: the slot is inside its box, 13 from the right, on the name line's middle (11 from the top).
  const slot = nodes(two, "Animated.View").find(
    (node) => styleOf(node).position === "absolute",
  );
  expect(styleOf(slot!)).toMatchObject({ top: 11, right: 13 });
  // The name line is one line, so its room costs no height: it keeps it.
  const line = nodes(two, "View").find(
    (node) => styleOf(node).paddingRight === 30,
  );
  expect(line).toBeDefined();
  // Without a name line the words keep no room: the sparkle stands in the corner over the time's column, above the time, so no
  // line of the words is narrower for it and a late sparkle re-wraps nothing.
  const bare = withSparkle(1, bubbleFixture());
  expect(
    nodes(bare, "View").some((node) => styleOf(node).paddingRight === 30),
  ).toBe(false);
  const corner = nodes(bare, "Animated.View").find(
    (node) => styleOf(node).position === "absolute",
  );
  expect(styleOf(corner!)).toMatchObject({ top: 3, right: 13 });
  const without = drawn({
    view: bubbleFixture(),
    media: null,
    sparkle: null,
  });
  // A bubble drawn with its sparkle keeps the words' free column for it (the time beside the words); one without sets its time inline after the words (WhatsApp's wrap).
  const row = (tree: unknown) =>
    nodes(tree, "View").filter(
      (node) => styleOf(node).justifyContent === "flex-end",
    );
  expect(row(bare)).toHaveLength(1);
  expect(row(without)).toEqual([]);
  // The tap is the sparkle's own button; the bubble under it is not one, as nothing acts on it.
  expect(nodes(one, "Pressable")).toHaveLength(1);
  expect(bubbleSurface(one).props.accessibilityRole).toBeUndefined();
  // No sparkle, no slot, no room.
  const none = drawn({
    view: bubbleFixture(incoming),
    media: null,
    sparkle: null,
  });
  // No slot (the time's own corner, a plain view, is not one).
  expect(
    nodes(none, "Animated.View").some(
      (node) => styleOf(node).position === "absolute",
    ),
  ).toBe(false);
  expect(
    nodes(none, "View").some((node) => styleOf(node).paddingRight === 30),
  ).toBe(false);
});

test("a sparkle that arrives after its bubble was first drawn fades in over 200 ms in its place; one that was there at the first draw is drawn at once (V9)", () => {
  useThemeKind("ios-glass");
  env.native.motion.length = 0;
  const sparkle = createElement(Sparkle, { count: 1 });
  const present = mount(Bubble, {
    view: bubbleFixture(),
    media: null,
    sparkle,
    sparkleLate: true,
  });
  present.flush();
  expect(env.native.motion).toEqual(["timing 1 native"]);
  env.native.motion.length = 0;
  const settled = mount(Bubble, {
    view: bubbleFixture(),
    media: null,
    sparkle,
  });
  settled.flush();
  expect(env.native.motion).toEqual([]);
  present.unmount();
  settled.unmount();
});

test("on Android a long press asks for the message's options, which a screen reader gets as an action; where nothing handles it (a send not yet in the chat, or iOS, whose context menu owns it) there is none", () => {
  useThemeKind("android");
  onAndroid();
  let pressed = 0;
  const tree = drawn({
    view: bubbleFixture(),
    media: null,
    sparkle: null,
    onLongPress: () => {
      pressed += 1;
    },
  });
  const bubble = bubbleSurface(tree);
  expect(bubble.props).toMatchObject({
    accessible: true,
    accessibilityLabel: "Lunch at 12, bring the durian, 08:44",
    accessibilityActions: [{ name: "longpress", label: "Message options" }],
  });
  call(bubble, "onLongPress");
  call(bubble, "onAccessibilityAction", {
    nativeEvent: { actionName: "longpress" },
  });
  expect(pressed).toBe(2);
  // A send not yet in the chat has no options to ask for.
  const sent = bubbleSurface(
    drawn({ view: bubbleFixture(), media: null, sparkle: null }),
  );
  expect(sent.props.onLongPress).toBeUndefined();
  expect(sent.props.accessibilityActions).toBeUndefined();
  // The bubble is not measured to be copied somewhere: nothing holds its view.
  const [outer] = nodes(tree, "View");
  expect(outer?.props.ref).toBeUndefined();
  expect(outer?.props.collapsable).toBeUndefined();
  // On iOS the context menu around the bubble owns the long press: the bubble has none, and no "Message options" action.
  useThemeKind("ios-glass");
  onIos();
  const ios = bubbleSurface(
    drawn({
      view: bubbleFixture(),
      media: null,
      sparkle: null,
      onLongPress: () => {
        pressed += 1;
      },
    }),
  );
  expect(ios.props.onLongPress).toBeUndefined();
  expect(ios.props.accessibilityActions).toBeUndefined();
  expect(pressed).toBe(2);
});

test("a bubble in the context menu's host has no parent to take 78% of, so its width is a budget in points", () => {
  useThemeKind("ios-glass");
  // 390 wide, 16 of list padding on each side: 78% of the 358 the row has, less the 44 a group's avatar column takes.
  const budget = (avatarColumn: number, windowWidth = 390) =>
    bubbleBudget({ windowWidth, sidePadding: 16, avatarColumn });
  expect(budget(0)).toBe(279);
  expect(budget(44)).toBe(244);
  // Whole points, and it follows the window: a rotation or a narrower phone draws it again.
  expect(Number.isInteger(budget(44, 393))).toBe(true);
  expect(budget(0, 844)).toBeGreaterThan(budget(0));
  expect(budget(0, 320)).toBeLessThan(budget(0));
  // A window narrower than its padding leaves no room, never a negative width.
  expect(budget(44, 40)).toBe(0);

  // A text bubble is at most that wide; a photo is exactly that wide: numbers, never a percentage.
  const text = drawn({
    view: bubbleFixture(),
    media: null,
    sparkle: null,
    width: budget(44),
  });
  expect(nodes(text, "View")[0]?.props.style).toEqual({ maxWidth: 244 });
  const photo = drawn({
    view: bubbleFixture({ photo: true, text: null }),
    media: () => createElement("View", { testID: "photo" }),
    sparkle: null,
    width: budget(0),
  });
  expect(nodes(photo, "View")[0]?.props.style).toEqual({ width: 279 });
  // Where nothing hosts the bubble (Android, and its preview of nothing) the row's 78% stands.
  expect(
    nodes(
      drawn({ view: bubbleFixture(), media: null, sparkle: null }),
      "View",
    )[0]?.props.style,
  ).toEqual({ maxWidth: "78%" });
});

test("a bubble at the top of an inline group hosted by a native view is the group's whole width, so its time ends on the cards' edge (AD5-3)", () => {
  // The group is 78% of the row with the avatar column inside it, where a plain bubble beside the avatar is 78% of what is left: 279 against 244 at 390.
  let width: number | undefined;
  let plain: number | undefined;
  const probe = () => {
    width = useBubbleWidth(true, true);
    plain = useBubbleWidth(true);
    return null;
  };
  useThemeKind("ios-glass");
  draw(probe, {});
  expect(width).toBe(279);
  expect(plain).toBe(244);
  useThemeKind("android");
  draw(probe, {});
  expect(width).toBeUndefined();

  useThemeKind("ios-glass");
  const group = (shown: boolean, hosted: number | undefined) => {
    const bubble = createElement(Bubble, {
      view: bubbleFixture(),
      media: null,
      sparkle: null,
      grouped: true,
      ...(hosted === undefined ? {} : { width: hosted }),
    });
    return draw(InlineSuggestions, {
      bubble,
      shown,
      ...(hosted === undefined ? {} : { width: hosted }),
      replied: null,
      suggestions: [],
      status: null,
      onFill: () => undefined,
    });
  };
  // Shown: the group and its bubble are the same width, the bubble exactly (not at most), so the time sits on the trailing padding.
  const shown = nodes(group(true, 279), "View");
  expect(shown[0]?.props.style).toMatchObject({ width: 279 });
  expect(shown[1]?.props.style).toEqual({ width: 279 });
  // Not shown (the reply sheet is up for the message, which is held over the sheet): the same width, so its lines never change.
  expect(nodes(group(false, 279), "View")[1]?.props.style).toEqual({
    width: 279,
  });
  // Without a hosted width (Android, the catalogue) the group is its share of the row and the bubble fills it.
  const share = nodes(group(true, undefined), "View");
  expect(share[0]?.props.style).toMatchObject({ width: "78%" });
  expect(share[1]?.props.style).toEqual({ maxWidth: "100%" });
});

test("a photo fills the bubble at the message width, inset 3 with concentric corners, and carries the time when it has no caption", () => {
  useThemeKind("ios-glass");
  const frames: unknown[] = [];
  const media = (frame: unknown) => {
    frames.push(frame);
    return createElement("View", { testID: "photo" });
  };
  const bare = drawn({
    view: bubbleFixture({ photo: true, text: null }),
    media,
    sparkle: null,
  });
  expect(nodes(bare, "View")[0]?.props.style).toEqual({ width: "78%" });
  expect(styleOf(bubbleSurface(bare)).padding).toBe(3);
  expect(frames[0]).toEqual({
    corners: { topLeft: 15, topRight: 15, bottomRight: 15, bottomLeft: 3 },
    pill: "08:44",
  });
  // Under a name the top corners are 8, and a caption below carries the time.
  const captioned = drawn({
    view: bubbleFixture({ ...incoming, photo: true, text: "Lunch" }),
    media,
    sparkle: null,
  });
  expect(frames[1]).toEqual({
    corners: { topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 6 },
    pill: null,
  });
  expect(text(captioned)).toContain("Lunch");
  expect(text(captioned)).toContain("08:44");
});

test("a bare photo carries its sparkle in a dark pill on the photo; a named one keeps it on the name line", () => {
  useThemeKind("ios-glass");
  // The pill is dark whoever sent the photo and in light and dark appearance alike, so the sparkle on it is the fixed white, never the outgoing bubble's text colour (which is dark on a light bubble in dark mode).
  const sparkle = createElement(Sparkle, {
    count: 1,
    tone: "onFixed",
    onPress: () => undefined,
  });
  const bare = drawn({
    view: bubbleFixture({ mine: true, photo: true, text: null }),
    media: () => createElement("View", {}),
    sparkle,
  });
  const pill = nodes(bare, "Animated.View").find(
    (node) => styleOf(node).backgroundColor === env.theme.color.scrim.media,
  );
  expect(styleOf(pill!)).toMatchObject({
    position: "absolute",
    top: 9,
    right: 9,
  });
  expect(styleOf(symbols(bare, "memory")[0]!)).toBeDefined();
  expect(symbols(bare, "memory")[0]?.props.tintColor).toBe(
    env.theme.color.text.onMedia,
  );
  for (const kind of ["ios-dark", "android-dark"] as const) {
    useThemeKind(kind);
    const dark = drawn({
      view: bubbleFixture({ photo: true, text: null }),
      media: () => createElement("View", {}),
      sparkle,
    });
    expect(symbols(dark, "memory")[0]?.props.tintColor).toBe("#FFFFFF");
  }
  useThemeKind("ios-glass");
  const named = drawn({
    view: bubbleFixture({ ...incoming, photo: true, text: null }),
    media: () => createElement("View", {}),
    sparkle: createElement(Sparkle, { count: 1, onPress: () => undefined }),
  });
  const slot = nodes(named, "Animated.View").find(
    (node) => styleOf(node).position === "absolute",
  );
  expect(styleOf(slot!)).toMatchObject({ top: 11, right: 13 });
});

test("a message row puts the user's bubble on the right and keeps a group's avatar column", () => {
  useThemeKind("ios-glass");
  const row = (overrides: r<Record<string, unknown>>, grouped = false) =>
    draw(MessageRow, {
      mine: false,
      avatar: "none",
      gap: "between",
      photo: createElement("View", { testID: "avatar" }),
      bubble: createElement("View", { testID: "bubble" }),
      grouped,
      ...overrides,
    });
  const ids = (tree: unknown) =>
    nodes(tree, "View").flatMap((node) =>
      typeof node.props.testID === "string" ? [node.props.testID] : [],
    );
  const mine = row({ mine: true });
  expect(styleOf(nodes(mine, "View")[1]!).justifyContent).toBe("flex-end");
  expect(ids(mine)).toEqual(["bubble"]);
  // The last bubble of a run draws the avatar; the others keep its place, hidden from screen readers.
  expect(ids(row({ avatar: "shown" }))).toEqual(["avatar", "bubble"]);
  const kept = row({ avatar: "kept" });
  expect(ids(kept)).toEqual(["bubble"]);
  expect(
    nodes(kept, "View").some(
      (node) =>
        node.props.accessible === false &&
        styleOf(node).width === 36 &&
        styleOf(node).height === 36,
    ),
  ).toBe(true);
  // 2 pt above a bubble inside a run, 8 between runs.
  expect(styleOf(nodes(row({ gap: "run" }), "View")[0]!).paddingTop).toBe(2);
  expect(styleOf(nodes(row({}), "View")[0]!).paddingTop).toBe(8);
  // A bubble that is an inline group (C137) has the avatar at the group's top, beside the message, not beside its last suggestion.
  expect(styleOf(nodes(row({ avatar: "shown" }), "View")[1]!).alignItems).toBe(
    "flex-end",
  );
  const grouped = row({ avatar: "shown" }, true);
  expect(ids(grouped)).toEqual(["avatar", "bubble"]);
  expect(styleOf(nodes(grouped, "View")[1]!).alignItems).toBe("flex-start");
});

const frame = {
  corners: { topLeft: 15, topRight: 15, bottomRight: 15, bottomLeft: 3 },
  pill: "08:46",
};
const image = (overrides: r<Record<string, unknown>> = {}) => ({
  state: { kind: "waiting" },
  uri: null,
  drawn: false,
  attempt: 0,
  onLoad: () => undefined,
  onError: () => undefined,
  ...overrides,
});

test("a photo that has not drawn shows the Image icon with the time, and a captioned photo carries none", () => {
  useThemeKind("ios-glass");
  const waiting = draw(MessageMedia, { kind: "image", image: image(), frame });
  expect(glyphs(waiting)).toEqual(["photo"]);
  expect(nodes(waiting, "Image")).toHaveLength(0);
  expect(text(waiting)).toBe("08:46");
  // The frame is the one the bubble gave: its corners, which the kit's photo draws (the kit's own test pins how).
  expect(styleOf(nodes(waiting, "View")[0]!)).toMatchObject({
    borderTopLeftRadius: 15,
    borderBottomLeftRadius: 3,
  });
  // With a caption the pill is not drawn.
  const captioned = draw(MessageMedia, {
    kind: "image",
    image: image(),
    frame: { ...frame, pill: null },
  });
  expect(text(captioned)).toBe("");
});

test("a drawn photo is labelled Photo and a photo that failed says why; other attachments are named", () => {
  useThemeKind("ios-glass");
  const drawn = draw(MessageMedia, {
    kind: "image",
    image: image({
      state: { kind: "ready", uri: "file:///cache/a.jpg" },
      uri: "file:///cache/a.jpg",
      drawn: true,
    }),
    frame,
  });
  const [photo] = nodes(drawn, "Image");
  expect(photo?.props).toMatchObject({
    accessibilityLabel: "Photo",
    accessible: true,
    recyclingKey: "file:///cache/a.jpg",
  });
  const loading = draw(MessageMedia, {
    kind: "image",
    image: image({
      state: { kind: "ready", uri: "file:///cache/a.jpg" },
      uri: "file:///cache/a.jpg",
    }),
    frame,
  });
  expect(nodes(loading, "Image")[0]?.props.accessibilityLabel).toBeUndefined();
  const failed = draw(MessageMedia, {
    kind: "image",
    image: image({ state: { kind: "unavailable", code: "too_large" } }),
    frame,
  });
  expect(text(failed)).toContain("Photo too large to show here");
  const voice = draw(MessageMedia, { kind: "voice", image: null, frame });
  expect(text(voice)).toBe("Voice message");
  // A voice message or audio has the waveform, not the document glyph (AD0-96); a file keeps the document.
  expect(glyphs(voice)).toEqual(["voice"]);
  expect(
    glyphs(draw(MessageMedia, { kind: "audio", image: null, frame })),
  ).toEqual(["voice"]);
  expect(
    glyphs(draw(MessageMedia, { kind: "file", image: null, frame })),
  ).toEqual(["document"]);
  expect(labelled(drawn, "Photo")).toHaveLength(1);
});

test("a photo's frame keeps one size while it is read and once it draws, and a photo that would not draw twice says so", () => {
  useThemeKind("ios-glass");
  const ready = {
    state: { kind: "ready", uri: "file:///cache/a.jpg" },
    uri: "file:///cache/a.jpg",
  };
  const waiting = draw(MessageMedia, { kind: "image", image: image(), frame });
  const drawing = draw(MessageMedia, {
    kind: "image",
    image: image(ready),
    frame,
  });
  const drawn = draw(MessageMedia, {
    kind: "image",
    image: image({ ...ready, drawn: true }),
    frame,
  });
  const size = (tree: unknown) => {
    const { padding: _padding, ...box } = styleOf(nodes(tree, "View")[0]!);
    return box;
  };
  expect(size(drawing)).toEqual(size(waiting));
  expect(size(drawn)).toEqual(size(waiting));
  expect(nodes(drawing, "Image")[0]?.props.source).toEqual({
    uri: "file:///cache/a.jpg",
    cacheKey: "file:///cache/a.jpg#0",
  });
  // A photo read again is a new source, so it loads again: no remount is needed.
  const retried = draw(MessageMedia, {
    kind: "image",
    image: image({ ...ready, attempt: 1 }),
    frame,
  });
  expect(nodes(retried, "Image")[0]?.props.source).toEqual({
    uri: "file:///cache/a.jpg",
    cacheKey: "file:///cache/a.jpg#1",
  });
  expect(nodes(retried, "Image")[0]?.props.key).toBeUndefined();
  const failedTwice = draw(MessageMedia, {
    kind: "image",
    image: image({ state: ready.state, attempt: 2 }),
    frame,
  });
  expect(text(failedTwice)).toContain("Photo not available");
  expect(nodes(failedTwice, "Image")).toHaveLength(0);
});

test("a message's reactions show at rest in a capsule under its bubble, on the bubble's side, and the row grows for them (C135, AD4 reactions at rest)", () => {
  useThemeKind("ios-glass");
  const row = (mine: boolean, reactions: readonly object[], avatar = "none") =>
    draw(MessageRow, {
      mine,
      avatar,
      gap: "between",
      photo: null,
      bubble: createElement("View", { testID: "bubble" }),
      grouped: false,
      reactions,
    });
  const words = (tree: unknown) =>
    nodes(tree, "Text").map((node) => text(node));
  // Emoji together, the total only when more than one reaction was given.
  const two = row(false, [
    { emoji: "👍", count: 1, mine: true },
    { emoji: "❤️", count: 2, mine: false },
  ]);
  expect(words(two)).toEqual(["👍❤️", "3"]);
  expect(words(row(false, [{ emoji: "😂", count: 1, mine: false }]))).toEqual([
    "😂",
  ]);
  // A screen reader hears them named.
  const labelled = nodes(two, "View").find(
    (node) => typeof node.props.accessibilityLabel === "string",
  );
  expect(labelled?.props.accessibilityLabel).toBe("Reactions: 👍, ❤️ 2");
  // The capsule is on the bubble's side: the person's own on the right, another's on the left after the avatar column.
  const placed = (tree: unknown) =>
    styleOf(
      nodes(tree, "View").find(
        (node) => styleOf(node).alignSelf !== undefined,
      )!,
    );
  expect(
    placed(row(true, [{ emoji: "👍", count: 1, mine: false }])),
  ).toMatchObject({ alignSelf: "flex-end", marginRight: 13 });
  expect(
    placed(row(false, [{ emoji: "👍", count: 1, mine: false }], "shown")),
  ).toMatchObject({ alignSelf: "flex-start", marginLeft: 13 + 44 });
  // No reaction, nothing drawn: the row is the bubble's alone.
  expect(words(row(false, []))).toEqual([]);
  expect(words(row(false, [{ emoji: "👍", count: 0, mine: false }]))).toEqual(
    [],
  );
});

test("the capsule of a message's reactions carries the name the screen gives it, so the iOS long-press menu lifts it with the bubble (AD5-9)", () => {
  useThemeKind("ios-glass");
  const row = (extra: r<Record<string, unknown>>) =>
    draw(MessageRow, {
      mine: false,
      avatar: "none",
      gap: "between",
      photo: null,
      bubble: createElement("View", { testID: "bubble" }),
      grouped: false,
      reactions: [{ emoji: "👍", count: 1, mine: false }],
      ...extra,
    });
  const named = (tree: unknown) =>
    nodes(tree, "View").filter((node) => node.props.nativeID !== undefined);
  const [capsule] = named(row({ reactionsId: reactionsViewId("m7") }));
  expect(capsule?.props.nativeID).toBe("reactions:m7");
  // A native view of its own, never folded into its parent: the menu finds the view, not its children.
  expect(capsule?.props.collapsable).toBe(false);
  expect(named(row({}))).toHaveLength(0);
  expect(
    named(row({ reactionsId: reactionsViewId("m7"), reactions: [] })),
  ).toHaveLength(0);
});
