import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  nodes,
  symbols,
  pressedStyle,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
} from "./ui.support";

const Avatar = await load("components/Avatar.tsx", "Avatar");
const Badge = await load("components/Badge.tsx", "Badge");
const NetworkBadge = await load("components/NetworkBadge.tsx", "NetworkBadge");
const Sparkle = await load("components/Sparkle.tsx", "Sparkle");
const ScrollEdge = await load("components/ScrollEdge.tsx", "ScrollEdge");

const HIDDEN = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
};

/** The avatar's circle, and its tint pair, as drawn. */
function tintOf(props: r<Record<string, unknown>>) {
  const tree = draw(Avatar, { size: 52, ...props });
  const circle = nodes(tree, "View").find(
    (node) => styleOf(node).overflow === "hidden",
  );
  const initials = nodes(tree, "Text")[0];
  return {
    tree,
    background: styleOf(circle!).backgroundColor,
    color: styleOf(initials!).color,
    text: text(initials),
    circle: styleOf(circle!),
  };
}

test("an avatar shows the name's initials on its grey, round at its size, fixed against large text", () => {
  useThemeKind("ios");
  const mum = tintOf({ name: "Mum" });
  expect(mum.text).toBe("M");
  expect(mum.circle).toMatchObject({ borderRadius: 26 });
  const family = tintOf({ name: "Tan family" });
  expect(family.text).toBe("TF");
  expect(tintOf({ name: "明天 一起" }).text).toBe("明一");
  const [initials] = nodes(family.tree, "Text");
  expect(initials?.props.allowFontScaling).toBe(false);
  expect(styleOf(initials!).fontSize).toBe(18);
  expect(tintOf({ name: "WJ", size: 36 }).circle.borderRadius).toBe(18);
});

test("every avatar is the one neutral monogram: the same grey and initials colour for any name or seed (C135)", () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    useThemeKind(kind);
    const pairs = [
      { name: "Tan family", seed: "chat-1" },
      { name: "Renamed", seed: "chat-1" },
      { name: "x", seed: "chat-2" },
      { name: "Mum" },
      ...Array.from({ length: 30 }, (_, index) => ({
        name: "x",
        seed: `chat-${String(index)}`,
      })),
    ].map((props) => tintOf(props));
    for (const pair of pairs) {
      expect(pair.background).toEqual(env.theme.avatar.background);
      expect(pair.color).toEqual(env.theme.avatar.text);
    }
  }
});

test("the monogram follows the appearance: dark grey initials on light grey in light, light on dark grey in dark", () => {
  useThemeKind("android");
  expect(tintOf({ name: "Mum", seed: "chat-1" })).toMatchObject({
    background: "#E5E5EA",
    color: "#3C3C43",
  });
  useThemeKind("android-dark");
  expect(tintOf({ name: "Mum", seed: "chat-1" })).toMatchObject({
    background: "#3A3A3C",
    color: "#EBEBF5",
  });
  // iOS draws the pair dynamically, so one value serves both appearances.
  useThemeKind("ios-dark");
  expect(tintOf({ name: "Mum", seed: "chat-1" }).background).toEqual({
    dynamic: { light: "#E5E5EA", dark: "#3A3A3C" },
  });
});

test("an avatar is decoration beside a name, and an image when it stands alone", () => {
  useThemeKind("ios");
  const [beside] = nodes(draw(Avatar, { name: "Mum", size: 52 }), "View");
  expect(beside?.props).toMatchObject(HIDDEN);
  const alone = draw(Avatar, { name: "Mum", size: 52, label: "Mum" });
  expect(nodes(alone, "View")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
    accessibilityLabel: "Mum",
  });
  const photo = draw(Avatar, {
    name: "Mum",
    size: 52,
    photo: createElement("View", { testID: "photo" }),
  });
  expect(
    nodes(photo, "View").some((node) => node.props.testID === "photo"),
  ).toBe(true);
});

test("an avatar draws a photo file over its initials once it is ready, and the photo is decoration", () => {
  useThemeKind("ios");
  const events: string[] = [];
  const image = (uri: string | null, attempt = 0) => ({
    uri,
    attempt,
    onLoad: () => events.push("load"),
    onError: () => events.push("error"),
  });
  // Not ready yet: only the initials.
  expect(
    nodes(draw(Avatar, { name: "Mum", size: 52, image: image(null) }), "Image"),
  ).toHaveLength(0);
  const ready = draw(Avatar, {
    name: "Mum",
    size: 52,
    image: image("file:///mum.jpg"),
  });
  const [photo] = nodes(ready, "Image");
  expect(photo?.props.source).toEqual({ uri: "file:///mum.jpg" });
  expect(photo?.props.accessible).toBe(false);
  expect(styleOf(photo!)).toMatchObject({
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  });
  (photo?.props.onLoad as () => void)();
  (photo?.props.onError as () => void)();
  expect(events).toEqual(["load", "error"]);
  // The initials stay beneath it until it draws.
  expect(text(nodes(ready, "Text")[0])).toBe("M");
});

test("an avatar's network badge sits past its bottom-right corner and names the network only when the avatar does", () => {
  useThemeKind("ios");
  const beside = draw(Avatar, { name: "Mum", size: 52, network: "whatsapp" });
  const placement = nodes(beside, "View").find(
    (node) =>
      styleOf(node).position === "absolute" && styleOf(node).right === -4,
  );
  expect(styleOf(placement!)).toMatchObject({ right: -4, bottom: -4 });
  expect(
    nodes(beside, "View").filter(
      (node) => node.props.accessibilityLabel === "WhatsApp",
    ),
  ).toHaveLength(0);
  const alone = draw(Avatar, {
    name: "Mum",
    size: 52,
    network: "whatsapp",
    label: "Mum",
  });
  expect(
    nodes(alone, "View").filter(
      (node) => node.props.accessibilityLabel === "WhatsApp",
    ),
  ).toHaveLength(1);
  useThemeKind("android");
  const android = draw(Avatar, { name: "Mum", size: 52, network: "whatsapp" });
  expect(
    nodes(android, "View").some((node) => styleOf(node).right === -2),
  ).toBe(true);
});

test("each network's badge is its colour with a generic glyph, a 2 pt ring (drawn, not a border) and the network's name", () => {
  useThemeKind("ios");
  for (const [network, fill, glyph, label] of [
    ["whatsapp", "#168A4A", "whatsapp", "WhatsApp"],
    ["instagram", "#C1356F", "instagram", "Instagram"],
    ["facebook_messenger", "#0A6CF0", "messenger", "Messenger"],
  ] as const) {
    const tree = draw(NetworkBadge, { network });
    const [badge] = nodes(tree, "View");
    expect(badge?.props).toMatchObject({
      accessible: true,
      accessibilityRole: "image",
      accessibilityLabel: label,
    });
    expect(styleOf(badge!)).toMatchObject({
      width: 16,
      height: 16,
      borderRadius: 8,
      padding: 2,
      backgroundColor: env.theme.colors.pageList,
    });
    expect(styleOf(nodes(tree, "View")[1]!)).toMatchObject({
      borderRadius: 6,
      backgroundColor: fill,
    });
    // The glyph is white on the badge in light and in dark.
    expect(symbols(tree, glyph)[0]?.props).toMatchObject({
      size: 9,
      tintColor: "#FFFFFF",
    });
  }
  const decorative = nodes(
    draw(NetworkBadge, {
      network: "whatsapp",
      decorative: true,
      ring: "surface",
    }),
    "View",
  )[0];
  expect(decorative?.props).toMatchObject(HIDDEN);
  expect(styleOf(decorative!).backgroundColor).toBe(env.theme.colors.surface);
});

test("a count badge shows the number, caps at 99+, and is absent at zero", () => {
  useThemeKind("ios");
  expect(text(draw(Badge, { count: 5 }))).toBe("5");
  expect(text(draw(Badge, { count: 99 }))).toBe("99");
  expect(text(draw(Badge, { count: 100 }))).toBe("99+");
  expect(draw(Badge, { count: 0 })).toBeNull();
  const [pill] = nodes(draw(Badge, { count: 5 }), "View");
  expect(styleOf(pill!)).toMatchObject({
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: env.theme.colors.tint,
  });
  expect(styleOf(nodes(draw(Badge, { count: 5 }), "Text")[0]!)).toMatchObject({
    color: env.theme.colors.onTint,
    fontSize: 13,
    fontWeight: "600",
  });
  const [corner] = nodes(draw(Badge, { count: 5, size: "compact" }), "View");
  expect(styleOf(corner!)).toMatchObject({
    minWidth: 16,
    height: 16,
    borderRadius: 8,
  });
});

test("a label badge is a tinted chip, and a badge is silent to screen readers unless it has a label", () => {
  useThemeKind("ios");
  const chip = draw(Badge, { label: "This device" });
  expect(text(chip)).toBe("This device");
  expect(styleOf(nodes(chip, "View")[0]!)).toMatchObject({
    backgroundColor: env.theme.tokens.accent,
    height: 20,
    borderRadius: 10,
  });
  expect(styleOf(nodes(chip, "Text")[0]!).color).toBe(env.theme.colors.tint);
  expect(nodes(chip, "View")[0]?.props).toMatchObject(HIDDEN);
  const named = draw(Badge, { count: 3, accessibilityLabel: "3 unread" });
  expect(nodes(named, "View")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityLabel: "3 unread",
  });
  useThemeKind("android");
  expect(
    styleOf(nodes(draw(Badge, { label: "Yours" }), "View")[0]!).backgroundColor,
  ).toBe("#E5E5E5");
});

test("memory sparkles: none, one for one memory, two overlapping for several", () => {
  useThemeKind("ios");
  expect(draw(Sparkle, { count: 0 })).toBeNull();
  expect(symbols(draw(Sparkle, { count: 1 }), "memory")).toHaveLength(1);
  expect(symbols(draw(Sparkle, { count: 2 }), "memory")).toHaveLength(2);
  expect(symbols(draw(Sparkle, { count: 7 }), "memory")).toHaveLength(2);
  const [glyph] = symbols(draw(Sparkle, { count: 1 }), "memory");
  expect(glyph?.props).toMatchObject({
    size: 14,
    tintColor: env.theme.colors.tint,
  });
});

test("a sparkle on the user's own bubble is drawn light, where the tint would not show", () => {
  useThemeKind("ios");
  const glyph = (tone?: string) =>
    symbols(
      draw(Sparkle, { count: 1, ...(tone === undefined ? {} : { tone }) }),
      "memory",
    )[0]?.props.tintColor;
  expect(glyph()).toBe(env.theme.colors.tint);
  expect(glyph("tint")).toBe(env.theme.colors.tint);
  // The outgoing bubble is the accent, so the sparkle on it is the accent's opposite neutral.
  expect(glyph("onBubble")).toBe(env.theme.colors.onBubbleOut);
});

test("a tappable sparkle is a button with a full touch area that names the memories; a plain one is an image", () => {
  useThemeKind("ios");
  const opened: string[] = [];
  const tree = draw(Sparkle, {
    count: 2,
    onPress: () => opened.push("sources"),
  });
  const [button] = nodes(tree, "Pressable");
  expect(button?.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityLabel: "2 memories from this message",
  });
  const slop = button?.props.hitSlop as { top: number; left: number };
  expect(14 + slop.top * 2).toBeGreaterThanOrEqual(44);
  expect(14 + slop.left * 2).toBeGreaterThanOrEqual(44);
  (button?.props.onPress as () => void)();
  expect(opened).toEqual(["sources"]);
  expect(
    nodes(draw(Sparkle, { count: 1, onPress: () => undefined }), "Pressable")[0]
      ?.props.accessibilityLabel,
  ).toBe("1 memory from this message");
  const plain = draw(Sparkle, { count: 1 });
  expect(nodes(plain, "Pressable")).toHaveLength(0);
  expect(nodes(plain, "View")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
  });
  expect(touchHeight(button!)).toBeGreaterThan(0);
});

test("a sparkle gives press feedback: it dims on iOS and ripples past its glyph on Android, with a 48 dp touch area", () => {
  useThemeKind("ios");
  const ios = nodes(
    draw(Sparkle, { count: 1, onPress: () => undefined }),
    "Pressable",
  )[0]!;
  expect(pressedStyle(ios).opacity).toBe(0.6);
  expect(ios.props.android_ripple).toBeUndefined();
  useThemeKind("android");
  const android = nodes(
    draw(Sparkle, { count: 1, onPress: () => undefined }),
    "Pressable",
  )[0]!;
  expect(pressedStyle(android).opacity).toBeUndefined();
  expect(android.props.android_ripple).toEqual({
    color: env.theme.tokens.pressed,
    borderless: true,
  });
  const slop = android.props.hitSlop as { top: number; left: number };
  expect(14 + slop.top * 2).toBeGreaterThanOrEqual(48);
  expect(14 + slop.left * 2).toBeGreaterThanOrEqual(48);
});

test("a scroll edge fades the page colour over the edge of the content and takes no touches", () => {
  useThemeKind("ios");
  const bottom = nodes(
    draw(ScrollEdge, { edge: "bottom", height: 90 }),
    "View",
  )[0];
  expect(bottom?.props).toMatchObject({ pointerEvents: "none", ...HIDDEN });
  expect(styleOf(bottom!)).toMatchObject({
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 90,
  });
  // A gradient is a CSS string, so the fade reads the colour the system draws
  // for the page: #F2F2F7 in light.
  expect(styleOf(bottom!).experimental_backgroundImage).toBe(
    "linear-gradient(to bottom, rgba(242,242,247,0) 0%, rgba(242,242,247,0.7) 50%, rgba(242,242,247,1) 100%)",
  );
  const top = nodes(
    draw(ScrollEdge, { edge: "top", height: 112, color: "pageList" }),
    "View",
  )[0];
  expect(styleOf(top!)).toMatchObject({ top: 0, height: 112 });
  expect(styleOf(top!).experimental_backgroundImage).toBe(
    "linear-gradient(to bottom, rgba(255,255,255,0.94) 0%, rgba(255,255,255,0.78) 55%, rgba(255,255,255,0) 100%)",
  );
  useThemeKind("android");
  const fade = () =>
    String(
      styleOf(
        nodes(draw(ScrollEdge, { edge: "bottom", height: 52 }), "View")[0]!,
      ).experimental_backgroundImage,
    );
  expect(fade()).toContain("rgba(250,250,250,0)");
  // In dark the fade is into the dark page, not the light one.
  useThemeKind("android-dark");
  expect(fade()).toContain("rgba(10,10,10,0)");
  useThemeKind("ios-dark");
  expect(fade()).toContain("rgba(0,0,0,0)");
});
