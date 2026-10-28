import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  styleOf,
  text,
  textAncestor,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { drawsFlatFill, glassOf, iosStyleOf } from "./ui-kit.support";
import { scrollEdge } from "./ui-native.support";
import { keyboard } from "./ui-motion.support";
import { warmRoles } from "./ui-glyph.support";

// The kit's button family (ui-library.md §7.2): Button, IconButton, LinkText
// and ActionArea. The tests pin the rules (§0 R-3, R-4; R3-02, R3-04, R3-27),
// not a screen's look.

const Button = await load("controls/index.ts", "Button");
const IconButton = await load("controls/index.ts", "IconButton");
const LinkText = await load("controls/index.ts", "LinkText");
const ActionArea = await load("controls/index.ts", "ActionArea");
const { snackbarLiftSlot } =
  (await import("../../../packages/client/messenger/src/ui/overlays/snackbar")) as {
    snackbarLiftSlot: {
      subscribe: (listener: (value: number | null) => void) => () => void;
    };
  };
const noop = () => undefined;
const IOS: ThemeKind[] = ["ios", "ios-dark"];
const ANDROID: ThemeKind[] = ["android", "android-dark"];

/** Draws on a platform, with the Android symbols the module's views take already drawn. */
async function drawOn(
  kind: ThemeKind,
  component: Component,
  props: r<Record<string, unknown>>,
): Promise<unknown> {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
  if (env.system.os === "android")
    await warmRoles(
      ["add", "send", "trash", "insert", "close", "more"],
      env.theme.color.text.primary,
    );
  const tree = draw(component, props);
  env.system.os = "ios";
  return tree;
}

/** The height of the capsule an iOS button draws: its label's frame with a minimum height. */
function capsuleHeight(tree: unknown): unknown {
  return modifiersOf(nodes(tree, "HStack")[0]!).find(
    (m) => m.$type === "frame" && m.minHeight !== undefined,
  )?.minHeight;
}

/** The system button of a SwiftUI tree: the one with a button style. */
function swiftButton(tree: unknown): Node {
  const found = nodes(tree, "SwiftButton").find((node: r<Node>) =>
    modifiersOf(node).some((modifier) => modifier.$type === "buttonStyle"),
  );
  if (found === undefined) throw new Error("No system button");
  return found;
}

/** The drawn tree as text, without functions, so two drawings can be compared. */
const shape = (tree: unknown): string => JSON.stringify(tree);

test("iOS: every button is Liquid Glass drawn by the system, the primary tinted with the accent and interactive, the rest plain, with no fill, rim or shadow of the app's own (R-3, C147)", async () => {
  for (const kind of IOS) {
    const primary = swiftButton(
      await drawOn(kind, Button, {
        label: "Continue",
        emphasis: "primary",
        onPress: noop,
      }),
    );
    expect(iosStyleOf(primary)).toBe("prominent");
    expect(glassOf(primary)).toMatchObject({
      glass: {
        variant: "regular",
        interactive: true,
        tint: env.theme.color.accent.fill,
      },
      shape: "capsule",
    });
    expect(drawsFlatFill(primary)).toBe(false);
    for (const emphasis of ["secondary", "tertiary", undefined]) {
      const other = swiftButton(
        await drawOn(kind, Button, {
          label: "Retry",
          onPress: noop,
          ...(emphasis === undefined ? {} : { emphasis }),
        }),
      );
      expect({
        emphasis,
        style: iosStyleOf(other),
      }).toEqual({ emphasis, style: "quiet" });
      // Plain glass, answering the touch: no tint, and no flat fill behind it.
      expect(glassOf(other)?.glass).toEqual({
        variant: "regular",
        interactive: true,
      });
      expect(drawsFlatFill(other)).toBe(false);
    }
  }
});

test("iOS: each size is the theme's capsule height, the same at every state; the bottom action spans its layout, the rest keep a 44 pt target", async () => {
  for (const size of ["small", "medium", "large"] as const) {
    const tree = await drawOn("ios", Button, {
      label: "Go",
      size,
      onPress: noop,
    });
    const button = swiftButton(tree);
    const height = env.theme.size.control.button[size];
    expect(capsuleHeight(tree)).toBe(height);
    const off = await drawOn("ios", Button, {
      label: "Go",
      size,
      disabled: true,
      onPress: noop,
    });
    expect(capsuleHeight(off)).toBe(height);
    const hit = modifiersOf(button).find((m) => m.$type === "frame");
    if (size === "large") {
      expect(hit).toBeUndefined();
      expect(nodes(tree, "SwiftHost")[0]?.props.matchContents).toEqual({
        vertical: true,
      });
    } else expect(hit).toMatchObject({ minWidth: 44, minHeight: 44 });
  }
});

test("Android: filled, tonal and text at M3 Expressive's XS, S and M sizes; the bottom action is full width and 56 dp", async () => {
  const variants = {
    primary: "filled",
    secondary: "tonal",
    tertiary: "text",
  } as const;
  for (const [emphasis, variant] of Object.entries(variants)) {
    const [view] = nodes(
      await drawOn("android", Button, { label: "Go", emphasis, onPress: noop }),
      "ButtonView",
    );
    expect(view?.props).toMatchObject({ variant, size: "small" });
  }
  const [small] = nodes(
    await drawOn("android", Button, {
      label: "Link",
      size: "small",
      onPress: noop,
    }),
    "ButtonView",
  );
  expect(small?.props.size).toBe("xsmall");
  // A row-end button is tonal with a visible fill (R3-02), the same quiet grey as a field (AD0-2).
  expect(small?.props.variant).toBe("tonal");
  expect(small?.props.containerColor).toBe(
    env.theme.color.surface.screen.inset,
  );
  const wide = await drawOn("android", Button, {
    label: "Continue",
    emphasis: "primary",
    size: "large",
    onPress: noop,
  });
  const [filled] = nodes(wide, "ButtonView");
  expect(filled?.props).toMatchObject({
    variant: "filled",
    size: "medium",
    fillWidth: true,
    containerColor: env.theme.color.accent.fill,
    contentColor: env.theme.color.text.onAccent,
  });
  // The words are what a screen reader says, so no separate description.
  expect(filled?.props.description).toBeUndefined();
  expect(nodes(wide, "ComposeHost")[0]?.props.seedColor).toBe(env.theme.seed);
});

test("an icon is drawn before the label on both platforms (+ Link, R3-04)", async () => {
  const props = { label: "Link", icon: "add", size: "small", onPress: noop };
  const ios = await drawOn("ios", Button, props);
  expect(
    nodes(ios, "SwiftImage").map((image) => image.props.systemName),
  ).toEqual([ICONS.add.ios]);
  expect(text(ios)).toBe("Link");
  const [view] = nodes(await drawOn("android", Button, props), "ButtonView");
  expect(String(view?.props.icon)).toContain(ICONS.add.android);
});

test("destructive is red on both platforms, and the system's destructive role on iOS", async () => {
  const props = { label: "Revoke", tone: "destructive", onPress: noop };
  const ios = swiftButton(await drawOn("ios", Button, props));
  expect(ios.props.role).toBe("destructive");
  const label = nodes(ios, "SwiftText")[0]!;
  expect(modifierOf(label, "foregroundStyle").style).toBe(
    env.theme.color.status.destructive,
  );
  const [view] = nodes(await drawOn("android", Button, props), "ButtonView");
  expect(view?.props.contentColor).toBe(env.theme.color.status.destructive);
});

test("busy shows a spinner in place of the label, keeps its colours and ignores a press; disabled takes the system's disabled style", async () => {
  const pressed: string[] = [];
  const busy = {
    label: "Saving",
    emphasis: "primary",
    busy: true,
    onPress: () => pressed.push("pressed"),
  };
  const ios = await drawOn("ios", Button, busy);
  expect(nodes(ios, "ProgressView")).toHaveLength(1);
  // The words stay in the capsule, unseen, under the spinner: a busy button keeps its width (AD0-30).
  expect(text(ios)).toBe("Saving");
  const unseen = nodes(ios, "HStack").find((node: r<Node>) =>
    modifiersOf(node).some((m) => m.$type === "opacity"),
  );
  expect(unseen && modifierOf(unseen, "opacity").opacity).toBe(0);
  expect(unseen && text(unseen)).toBe("Saving");
  const button = swiftButton(ios);
  // Not the dimmed disabled style: the prominent glass stays, and a press does nothing.
  expect(modifierOf(button, "disabled").disabled).toBe(false);
  expect(iosStyleOf(button)).toBe("prominent");
  expect(modifiersOf(button).map((m) => m.$type)).not.toContain("onTapGesture");
  (button.props.onPress as () => void)();
  // The loading indicator sits over the button's unseen words, which keep its width, in its own fill (K-5), and a press does nothing.
  const android = await drawOn("android", Button, busy);
  const [filled] = nodes(android, "ButtonView");
  expect(filled?.props).toMatchObject({
    label: "Saving",
    contentColor: "transparent",
    disabled: false,
    containerColor: env.theme.color.accent.fill,
  });
  expect(nodes(android, "LoadingIndicator")[0]?.props.color).toBe(
    env.theme.color.text.onAccent,
  );
  (filled?.props.onButtonPress as () => void)();
  const off = await drawOn("android", Button, {
    label: "Go",
    disabled: true,
    onPress: noop,
  });
  expect(nodes(off, "ButtonView")[0]?.props.disabled).toBe(true);
  const offIos = swiftButton(
    await drawOn("ios", Button, { label: "Go", disabled: true, onPress: noop }),
  );
  expect(
    modifierOf(nodes(offIos, "SwiftText")[0]!, "foregroundStyle").style,
  ).toBe(env.theme.color.text.disabled);
  expect(pressed).toEqual([]);
});

test("a spoken label that differs from the words reaches the screen reader on both platforms", async () => {
  const props = {
    label: "Revoke",
    accessibilityLabel: "Revoke iPhone 17",
    size: "small",
    onPress: noop,
  };
  const ios = swiftButton(await drawOn("ios", Button, props));
  expect(modifierOf(ios, "accessibilityLabel").label).toBe("Revoke iPhone 17");
  const [tonal] = nodes(await drawOn("android", Button, props), "ButtonView");
  expect(tonal?.props).toMatchObject({
    label: "Revoke",
    description: "Revoke iPhone 17",
  });
});

test("every visual prop of Button changes what it draws, on both platforms (§9.4)", async () => {
  const base = { label: "Go", onPress: noop };
  const changes: Record<string, unknown>[] = [
    { emphasis: "primary" },
    { emphasis: "tertiary" },
    { tone: "destructive" },
    { size: "small" },
    { size: "large" },
    { icon: "add" },
    { busy: true },
    { disabled: true },
  ];
  for (const kind of [...IOS, ...ANDROID]) {
    const plain = shape(await drawOn(kind, Button, base));
    for (const change of changes) {
      // iOS draws a tertiary as the secondary, its one glass look (§0 R-3, AD0-11); Android's is the text button.
      const same = kind.startsWith("ios") && change.emphasis === "tertiary";
      expect({
        kind,
        change,
        same:
          shape(await drawOn(kind, Button, { ...base, ...change })) === plain,
      }).toEqual({ kind, change, same });
    }
  }
});

test("IconButton: a glass circle on iOS, prominent for the primary, the glyph alone for the tertiary; Material's icon buttons on Android", async () => {
  const styles = {
    primary: "prominent",
    secondary: "quiet",
    tertiary: "plain",
  };
  for (const [emphasis, style] of Object.entries(styles)) {
    const button = swiftButton(
      await drawOn("ios", IconButton, {
        icon: "send",
        accessibilityLabel: "Send",
        emphasis,
        onPress: noop,
      }),
    );
    expect(iosStyleOf(button)).toBe(style);
    if (emphasis !== "tertiary")
      expect(glassOf(button)).toMatchObject({
        glass: {
          variant: "regular",
          interactive: true,
          ...(emphasis === "primary"
            ? { tint: env.theme.color.accent.fill }
            : {}),
        },
        shape: "circle",
      });
    else expect(glassOf(button)).toBeUndefined();
    // Whatever it draws, its touch target is 44 pt.
    expect(modifierOf(button, "frame")).toMatchObject({
      minWidth: 44,
      minHeight: 44,
    });
  }
  const variants = {
    primary: "filled",
    secondary: "tonal",
    tertiary: "standard",
  };
  for (const [emphasis, variant] of Object.entries(variants)) {
    const tree = await drawOn("android", IconButton, {
      icon: "send",
      accessibilityLabel: "Send",
      emphasis,
      onPress: noop,
    });
    const [view] = nodes(tree, "IconButtonView");
    expect(view?.props).toMatchObject({
      variant,
      size: "small",
      description: "Send",
    });
    // The host is the 48 dp touch target.
    expect(nodes(tree, "ComposeHost")[0]?.props.style).toContainEqual({
      width: 48,
      height: 48,
    });
  }
});

test("the suggestion's Fill is a quiet icon button with a visible fill, its glyph meaning into the input (R3-27)", async () => {
  // The corner arrow of a search suggestion, turned toward the field below; not the download glyph (AD0-26).
  expect(ICONS.insert).toEqual({
    ios: "arrow.down.left",
    android: "south_west",
  });
  const props = { icon: "insert", accessibilityLabel: "Fill", onPress: noop };
  const ios = swiftButton(await drawOn("ios", IconButton, props));
  expect(iosStyleOf(ios)).toBe("quiet");
  const image = nodes(ios, "SwiftImage")[0]!;
  expect(modifierOf(image, "foregroundStyle").style).toBe(
    env.theme.color.text.primary,
  );
  const [view] = nodes(
    await drawOn("android", IconButton, props),
    "IconButtonView",
  );
  expect(view?.props.variant).toBe("tonal");
  expect(view?.props.containerColor).toBe(env.theme.color.surface.screen.inset);
});

test("a busy IconButton keeps its fill and its spoken label on Android: the loading indicator is drawn over its unseen glyph (K-5)", async () => {
  const tree = await drawOn("android", IconButton, {
    icon: "send",
    accessibilityLabel: "Send",
    emphasis: "primary",
    busy: true,
    onPress: noop,
  });
  const [view] = nodes(tree, "IconButtonView");
  expect(view?.props).toMatchObject({
    variant: "filled",
    contentColor: "transparent",
    description: "Send",
    containerColor: env.theme.color.accent.fill,
  });
  expect(nodes(tree, "LoadingIndicator")).toHaveLength(1);
});

/** The looks a busy control can be in: each with the ink its words or glyph take, and the spinner must take the same. */
const BUSY_LOOKS = [
  {
    emphasis: "primary",
    ink: (c: r<typeof env.theme.color>) => c.text.onAccent,
  },
  {
    emphasis: "primary",
    tone: "destructive",
    ink: (c: r<typeof env.theme.color>) => c.text.onDestructive,
  },
  {
    emphasis: "secondary",
    ink: (c: r<typeof env.theme.color>) => c.text.primary,
  },
  {
    emphasis: "secondary",
    tone: "destructive",
    ink: (c: r<typeof env.theme.color>) => c.status.destructive,
  },
] as const;

test("a busy Button and a busy IconButton draw their spinner in the ink of their own words or glyph, on iOS in light and dark: on-accent on the accent, white on the destructive red, the label's ink on the glass (UL-72, C147)", async () => {
  for (const kind of IOS)
    for (const { ink, ...look } of BUSY_LOOKS) {
      const colour = ink(
        (useThemeKind(kind), env.theme.color) as r<typeof env.theme.color>,
      );
      const button = { label: "Save", onPress: noop, ...look };
      const idle = await drawOn(kind, Button, button);
      expect(
        modifierOf(nodes(idle, "SwiftText")[0]!, "foregroundStyle").style,
      ).toBe(colour);
      const busy = await drawOn(kind, Button, { ...button, busy: true });
      expect(modifierOf(nodes(busy, "ProgressView")[0]!, "tint").tint).toBe(
        colour,
      );
      const icon = {
        icon: "trash",
        accessibilityLabel: "Delete",
        onPress: noop,
        ...look,
      };
      const glyph = await drawOn(kind, IconButton, icon);
      expect(
        modifierOf(nodes(glyph, "SwiftImage")[0]!, "foregroundStyle").style,
      ).toBe(colour);
      const spinning = await drawOn(kind, IconButton, { ...icon, busy: true });
      expect(modifierOf(nodes(spinning, "ProgressView")[0]!, "tint").tint).toBe(
        colour,
      );
    }
  // A tertiary icon button is a quiet glyph in the secondary grey; its spinner is that grey.
  useThemeKind("ios");
  const quiet = {
    icon: "trash",
    accessibilityLabel: "Delete",
    emphasis: "tertiary",
    onPress: noop,
  };
  expect(
    modifierOf(
      nodes(
        await drawOn("ios", IconButton, { ...quiet, busy: true }),
        "ProgressView",
      )[0]!,
      "tint",
    ).tint,
  ).toBe(env.theme.color.text.secondary);
  // Android draws the loading indicator in the content colour the idle button's words have, over words and glyph laid out unseen (K-5).
  for (const kind of ANDROID)
    for (const { ink, ...look } of BUSY_LOOKS) {
      const colour = ink(
        (useThemeKind(kind), env.theme.color) as r<typeof env.theme.color>,
      );
      const busy = await drawOn(kind, Button, {
        label: "Save",
        onPress: noop,
        busy: true,
        ...look,
      });
      expect(nodes(busy, "ButtonView")[0]?.props.contentColor).toBe(
        "transparent",
      );
      expect(nodes(busy, "LoadingIndicator")[0]?.props.color).toBe(colour);
      const icon = await drawOn(kind, IconButton, {
        icon: "trash",
        accessibilityLabel: "Delete",
        onPress: noop,
        busy: true,
        ...look,
      });
      expect(nodes(icon, "IconButtonView")[0]?.props.contentColor).toBe(
        "transparent",
      );
      expect(nodes(icon, "LoadingIndicator")[0]?.props.color).toBe(colour);
    }
});

test("the circle of an iOS IconButton grows with its glyph, so the glyph keeps its share of it at every text size, and is the theme's size at the default size and below (UL-72, T14); Android's circle is the module's token, with its glyph drawn at the token's size", async () => {
  const circleOf = async (small: boolean, fontScale: number) => {
    env.window = { width: 390, height: 800, fontScale };
    const tree = await drawOn("ios", IconButton, {
      icon: "trash",
      accessibilityLabel: "Delete",
      ...(small ? { size: "small" } : {}),
      onPress: noop,
    });
    const image = nodes(tree, "SwiftImage")[0]!;
    const { width, height } = modifierOf(image, "frame");
    expect(width).toBe(height);
    const target = modifierOf(swiftButton(tree), "frame");
    return {
      side: width as number,
      glyph: modifierOf(image, "font").size as number,
      target: target.minWidth as number,
    };
  };
  try {
    for (const small of [false, true]) {
      const regular = await circleOf(small, 1);
      expect(regular.side).toBe(small ? 32 : 44);
      expect(await circleOf(small, 0.8)).toEqual(regular);
      for (const fontScale of [1.2, 2, 3]) {
        const larger = await circleOf(small, fontScale);
        // The regular glyph-to-circle ratio at every size: the glyph never nears the rim.
        expect(larger.glyph / larger.side).toBeCloseTo(
          regular.glyph / regular.side,
          6,
        );
        expect(larger.side).toBeGreaterThan(regular.side);
        // The touch target stays 44, whatever the circle draws.
        expect(larger.target).toBe(44);
      }
      // The glyph is held to the compact cap (1.35), and the circle with it.
      expect((await circleOf(small, 3)).side).toBeCloseTo(
        regular.side * 1.35,
        6,
      );
    }
    for (const fontScale of [1, 3]) {
      env.window = { width: 390, height: 800, fontScale };
      const tree = await drawOn("android", IconButton, {
        icon: "trash",
        accessibilityLabel: "Delete",
        onPress: noop,
      });
      expect(nodes(tree, "IconButtonView")[0]?.props.size).toBe("small");
      expect(nodes(tree, "ComposeHost")[0]?.props.style).toContainEqual({
        width: 48,
        height: 48,
      });
    }
  } finally {
    env.window = { width: 390, height: 800, fontScale: 1 };
  }
});

test("every visual prop of IconButton changes what it draws, on both platforms", async () => {
  const base = { icon: "add", accessibilityLabel: "Add", onPress: noop };
  const changes: Record<string, unknown>[] = [
    { emphasis: "primary" },
    { emphasis: "tertiary" },
    { tone: "destructive" },
    { size: "small" },
    { busy: true },
    { disabled: true },
    { icon: "send" },
  ];
  for (const kind of [...IOS, ...ANDROID]) {
    const plain = shape(await drawOn(kind, IconButton, base));
    for (const change of changes)
      expect({
        kind,
        change,
        same:
          shape(await drawOn(kind, IconButton, { ...base, ...change })) ===
          plain,
      }).toEqual({ kind, change, same: false });
  }
});

test("LinkText: a span of the text around it inside prose; on its own, a whole touch target", async () => {
  const pressed: string[] = [];
  const props = { label: "Terms", onPress: () => pressed.push("terms") };
  textAncestor._currentValue = true;
  const inline = await drawOn("ios", LinkText, props);
  textAncestor._currentValue = false;
  const [span] = nodes(inline, "Text");
  expect(span?.props).toMatchObject({ accessibilityRole: "link" });
  expect(nodes(inline, "Pressable")).toHaveLength(0);
  (span?.props.onPress as () => void)();
  for (const kind of ["ios", "android"] as const) {
    const alone = await drawOn(kind, LinkText, props);
    const [target] = nodes(alone, "Pressable");
    expect(target?.props.accessibilityRole).toBe("link");
    const style = (target?.props.style as (state: unknown) => unknown[])({
      pressed: false,
    });
    expect(style).toContainEqual(
      expect.objectContaining({
        minHeight: env.theme.size.hit,
        minWidth: env.theme.size.hit,
      }),
    );
    (target?.props.onPress as () => void)();
  }
  expect(pressed).toEqual(["terms", "terms", "terms"]);
});

test("ActionArea: one primary, always prominent and full width, the secondary above it (R-4)", async () => {
  const props = {
    primary: { label: "Subscribe", onPress: noop },
    secondary: { label: "See all plans", onPress: noop },
  };
  const ios = await drawOn("ios", ActionArea, props);
  // Both in one host, the secondary first, each a glass capsule.
  expect(nodes(ios, "SwiftHost")).toHaveLength(1);
  expect(drawsFlatFill(ios)).toBe(false);
  const buttons = nodes(ios, "SwiftButton");
  expect(buttons.map((b) => iosStyleOf(b))).toEqual(["quiet", "prominent"]);
  expect(buttons.map((b) => capsuleHeight(b))).toEqual([
    env.theme.size.control.button.large,
    env.theme.size.control.button.large,
  ]);
  expect(text(ios)).toBe("See all plansSubscribe");
  const android = await drawOn("android", ActionArea, props);
  const [secondary, primary] = nodes(android, "ButtonView");
  expect(secondary?.props).toMatchObject({
    label: "See all plans",
    variant: "tonal",
    size: "medium",
    fillWidth: true,
  });
  expect(primary?.props).toMatchObject({
    label: "Subscribe",
    variant: "filled",
    size: "medium",
    fillWidth: true,
  });
  // The area is the page's own colour: no band, no shadow, no divider.
  const area = everyNode(android)[0]!;
  expect(area.props.style).toMatchObject({
    backgroundColor: env.theme.color.surface.screen.base,
    position: "absolute",
  });
  // A text secondary is the tertiary emphasis: a text button on Android, drawn as the secondary on iOS.
  const quiet = {
    ...props,
    secondary: { ...props.secondary, emphasis: "tertiary" },
  };
  expect(
    nodes(await drawOn("android", ActionArea, quiet), "ButtonView")[0]?.props
      .variant,
  ).toBe("text");
  const quietIos = nodes(await drawOn("ios", ActionArea, quiet), "SwiftButton");
  expect(capsuleHeight(quietIos[0])).toBe(env.theme.size.control.button.medium);
  expect(iosStyleOf(quietIos[1]!)).toBe("prominent");
});

test("ActionArea: on iOS the area sits in the module's scroll edge container, down to the screen's bottom edge, so the page fades under it as under the system's bars; Android and a build without the module draw none (AD0-104)", async () => {
  const props = { primary: { label: "Continue", onPress: noop } };
  scrollEdge.available = true;
  const ios = await drawOn("ios", ActionArea, props);
  const [edge] = nodes(ios, "ScrollEdgeView");
  // The container holds the buttons' host and carries the area's own padding, the room under the buttons included.
  expect(nodes(edge, "SwiftHost")).toHaveLength(1);
  // The area is the page's own colour, so the page's content never runs through, around or below the buttons.
  expect(edge?.props.style).toMatchObject({
    paddingHorizontal: expect.any(Number),
    paddingBottom: expect.any(Number),
    backgroundColor: env.theme.color.surface.screen.base,
  });
  expect(
    nodes(await drawOn("android", ActionArea, props), "ScrollEdgeView"),
  ).toHaveLength(0);
  scrollEdge.available = false;
  const old = await drawOn("ios", ActionArea, props);
  expect(nodes(old, "ScrollEdgeView")).toHaveLength(0);
  expect(nodes(old, "SwiftHost")).toHaveLength(1);
  scrollEdge.available = true;
});

test("ActionArea: on both platforms a list under the area fades into it, in the page's colour, instead of being cut through by its edge (AD0-104)", async () => {
  const props = { primary: { label: "Continue", onPress: noop } };
  for (const platform of ["android", "ios"] as const) {
    const area = await drawOn(platform, ActionArea, props);
    // One holder above the area's top edge, 24 high, taking no touches and saying nothing to a screen reader.
    const holder = nodes(area, "View").find(
      (view) => view.props.pointerEvents === "none",
    );
    expect(holder?.props.style).toMatchObject({
      position: "absolute",
      top: -env.theme.spacing[6],
      height: env.theme.spacing[6],
    });
    // Its bands are the page's own colour, clear at the top and whole at the bottom, never a vector gradient (iOS colours are dynamic).
    const bands = nodes(holder!, "View").filter(
      (view) =>
        view !== holder && styleOf(view).height === env.theme.spacing[0.5],
    );
    expect(bands).toHaveLength(env.theme.spacing[6] / env.theme.spacing[0.5]);
    const opacities = bands.map((band) => Number(styleOf(band).opacity));
    expect(opacities[0]).toBeLessThan(0.05);
    expect(opacities.at(-1)).toBeGreaterThan(0.95);
    expect(opacities).toEqual([...opacities].sort((a, b) => a - b));
    expect(new Set(bands.map((band) => styleOf(band).backgroundColor))).toEqual(
      new Set([env.theme.color.surface.screen.base]),
    );
    expect(nodes(area, "Svg")).toHaveLength(0);
  }
});

test("ActionArea: on iOS its bottom is the keyboard's animated height a step above the pad's top, never below its own foot, in every frame of the pad's rise and fall, as a layout offset so its press is answered; Android's window resizes above its keyboard (v0.1 first-run keyboard)", () => {
  const props = { primary: { label: "Continue", onPress: noop } };
  const floating = (tree: unknown) =>
    nodes(tree, "Animated.View").find(
      (node) =>
        styleOf(node).position === "absolute" &&
        styleOf(node).bottom !== undefined,
    );
  // Where the area's bottom is while the pad stands this high, as the keyboard's shared value gives it.
  const bottomAt = (pad: number): number => {
    keyboard.height = pad;
    keyboard.isVisible = pad > 0;
    const area = mount(ActionArea, props);
    area.flush();
    const lifted = floating(area.tree)!;
    // A layout offset, not a transform: the native button of a translated view never answered its press.
    expect(styleOf(lifted).transform).toBeUndefined();
    expect(nodes(area.tree, "KeyboardStickyView")).toHaveLength(0);
    return styleOf(lifted).bottom as number;
  };
  useThemeKind("ios");
  // At rest the area stands at the screen's bottom with its own padding: the inset and a step.
  const foot = env.insets.bottom + 8;
  const step = 16;
  expect(bottomAt(0)).toBe(0);
  // Every frame of the rise (and, run backwards, of the fall): the buttons stand a step above the pad's top once it
  // is above the foot, and rest on the foot before; the gap to the pad's top is never anything else, and never negative.
  for (const pad of [0, 4, 12, 26, 27, 60, 150, 250, 300, 336]) {
    const bottom = bottomAt(pad);
    const buttons = bottom + foot;
    expect(buttons).toBe(Math.max(foot, pad + step));
    if (pad > foot - step) expect(buttons - pad).toBe(step);
  }
  // A page that mounts while the pad is leaving (the next step after a Continue) stays at its foot as the pad slides
  // away over it, so its buttons never move after their first frame; one that mounts under a pad that stays follows it.
  keyboard.height = 153;
  keyboard.isVisible = false;
  const leaving = mount(ActionArea, props);
  leaving.flush();
  expect(styleOf(floating(leaving.tree)!).bottom).toBe(0);
  keyboard.isVisible = true;
  const staying = mount(ActionArea, props);
  staying.flush();
  expect(styleOf(floating(staying.tree)!).bottom).toBe(153 + step - foot);
  keyboard.height = 0;
  keyboard.isVisible = false;
  useThemeKind("android");
  expect(
    nodes(draw(ActionArea, props), "View").find(
      (node) => styleOf(node).position === "absolute",
    ),
  ).toBeDefined();
  useThemeKind("ios");
});

test("ActionArea: while its screen is on top it tells the snackbar how far it reaches, so a notice rests above the primary button and never covers it (AD5-5)", async () => {
  const lifts: (number | null)[] = [];
  const stop = snackbarLiftSlot.subscribe((value) => lifts.push(value));
  const props = { primary: { label: "Save", onPress: noop } };
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    lifts.length = 0;
    const area = mount(ActionArea, props);
    area.flush();
    // Before its layout is known it reaches nowhere.
    expect(lifts).toEqual([]);
    const laidOut = everyNode(area.tree).find(
      (node) => node.props.onLayout !== undefined,
    )!.props.onLayout as (
      event: r<{ nativeEvent: { layout: { height: number } } }>,
    ) => void;
    laidOut({ nativeEvent: { layout: { height: 132 } } });
    area.update(props);
    area.flush();
    // The area's own height: the notice rests on its top edge, over the area's top padding, which is the step above the button.
    expect(lifts.at(-1)).toBe(132);
    // A page opened over it leaves it mounted, and its notices rest on that page's own edge.
    env.native.focused = false;
    area.update(props);
    area.flush();
    expect(lifts.at(-1)).toBeNull();
    env.native.focused = true;
    area.unmount();
  }
  stop();
});

test("ActionArea: a destructive primary is still the prominent one, in red; busy shows its spinner", async () => {
  const props = {
    primary: {
      label: "Delete account",
      tone: "destructive",
      busy: true,
      onPress: noop,
    },
  };
  const ios = swiftButton(await drawOn("ios", ActionArea, props));
  expect(iosStyleOf(ios)).toBe("prominent");
  // The destructive tint: the system red of iOS's own menus and alerts (AD0-4), on the glass of the busy button's capsule,
  // a stack of its unseen words and its spinner.
  expect(
    modifierOf(nodes(ios, "ZStack")[0]!, "glassEffect").glass,
  ).toMatchObject({ tint: env.theme.color.status.destructiveFill });
  expect(nodes(ios, "ProgressView")).toHaveLength(1);
  // Its label is white on the red in both appearances, never the accent's dark ink.
  const idle = await drawOn("ios", ActionArea, {
    primary: { ...props.primary, busy: false },
  });
  expect(
    modifierOf(nodes(idle, "SwiftText")[0]!, "foregroundStyle").style,
  ).toBe(env.theme.color.text.onDestructive);
  const android = await drawOn("android", ActionArea, props);
  expect(nodes(android, "ButtonView")[0]?.props).toMatchObject({
    containerColor: env.theme.color.status.destructiveFill,
    contentColor: "transparent",
  });
  expect(nodes(android, "LoadingIndicator")[0]?.props.color).toBe(
    env.theme.color.text.onDestructive,
  );
});
