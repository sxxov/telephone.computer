import { expect, test } from "bun:test";
import {
  decorations,
  draw,
  env,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  pressable,
  text,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";

// The small action (the Link pill, Copy code, Refine): the system's bordered
// capsule on iOS, Material's tonal, filled and text buttons on Android.

const PillButton = await load("components/PillButton.tsx", "PillButton");

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

test("the Link pill is a small bordered capsule in the tint, with an icon and a label, named for what it links", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(PillButton, {
    label: "Link",
    icon: "add",
    accessibilityLabel: "Link WhatsApp",
    onPress: () => pressed.push("link"),
  });
  // The button takes the width of its label; the host is as wide and tall as the 44 pt frame round it.
  expect(nodes(tree, "SwiftHost")[0]?.props.matchContents).toBe(true);
  const [button] = nodes(tree, "SwiftButton");
  expect(modifiersOf(button!).map((modifier) => modifier.$type)).toEqual([
    "buttonStyle",
    "buttonBorderShape",
    "controlSize",
    "tint",
    "disabled",
    "accessibilityLabel",
    "frame",
    "contentShape",
    "onTapGesture",
  ]);
  expect(modifierOf(button!, "buttonStyle").style).toBe("bordered");
  expect(modifierOf(button!, "buttonBorderShape").shape).toBe("capsule");
  expect(modifierOf(button!, "controlSize").size).toBe("small");
  expect(modifierOf(button!, "tint").tint).toBe(env.theme.tokens.primary);
  expect(modifierOf(button!, "accessibilityLabel").label).toBe("Link WhatsApp");
  // The capsule is under 44 pt, so a 44 pt frame round it takes a tap too, and that tap presses once.
  expect(modifierOf(button!, "frame")).toEqual({
    $type: "frame",
    minWidth: 44,
    minHeight: 44,
  });
  (modifierOf(button!, "onTapGesture").eventListener as () => void)();
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["link", "link"]);
  // The glyph is the table's SF Symbol at 14 pt, and the label 15 pt semibold, both in the tint.
  const [glyph] = nodes(tree, "SwiftImage");
  expect(glyph?.props.systemName).toBe(ICONS.add.ios);
  expect(modifierOf(glyph!, "font")).toMatchObject({
    size: 14,
    weight: "semibold",
  });
  const [label] = nodes(tree, "SwiftText");
  expect(modifierOf(label!, "font")).toMatchObject({
    textStyle: "subheadline",
    weight: "semibold",
  });
  expect(modifierOf(label!, "foregroundStyle").style).toBe(
    env.theme.tokens.primary,
  );
  expect(text(tree)).toBe("Link");
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(pressable(tree, "Link WhatsApp").props.accessibilityRole).toBe(
    "button",
  );
});

test("the filled pill is the prominent capsule with the on-tint label, and a disabled one is dimmed and takes no tap", () => {
  useThemeKind("ios-dark");
  const tree = draw(PillButton, {
    variant: "filled",
    label: "Refine",
    onPress: noop,
  });
  const [button] = nodes(tree, "SwiftButton");
  expect(modifierOf(button!, "buttonStyle").style).toBe("borderedProminent");
  expect(
    modifierOf(nodes(tree, "SwiftText")[0]!, "foregroundStyle").style,
  ).toBe(env.theme.tokens.primaryForeground);
  expect(nodes(tree, "SwiftImage")).toHaveLength(0);
  const off = draw(PillButton, {
    variant: "filled",
    label: "Refine",
    disabled: true,
    onPress: noop,
  });
  const [dimmed] = nodes(off, "SwiftButton");
  expect(modifierOf(dimmed!, "disabled")).toMatchObject({ disabled: true });
  expect(
    modifiersOf(dimmed!).some((modifier) => modifier.$type === "onTapGesture"),
  ).toBe(false);
  expect(modifierOf(nodes(off, "SwiftText")[0]!, "foregroundStyle").style).toBe(
    env.theme.tokens.disabledForeground,
  );
  expect(pressable(off, "Refine").props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
});

test("the text variant is a borderless tint label whose own frame is its 44 pt touch area, and it can be disabled", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const tree = draw(PillButton, {
      label: "Copy code",
      icon: "copy",
      variant: "text",
      onPress: noop,
    });
    const [button] = nodes(tree, "SwiftButton");
    expect(modifierOf(button!, "buttonStyle").style).toBe("borderless");
    expect(modifierOf(button!, "controlSize").size).toBe("regular");
    // No capsule to take the margin: the label's row is the 44 pt area.
    expect(
      modifiersOf(button!).some((modifier) => modifier.$type === "frame"),
    ).toBe(false);
    expect(modifierOf(nodes(tree, "HStack")[0]!, "frame")).toMatchObject({
      minHeight: 44,
    });
    expect(nodes(tree, "SwiftImage")[0]?.props.systemName).toBe(ICONS.copy.ios);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
  useThemeKind("ios-glass");
  const off = draw(PillButton, {
    label: "Link",
    disabled: true,
    onPress: noop,
  });
  expect(pressable(off, "Link").props.accessibilityState).toEqual({
    disabled: true,
  });
  expect(pressable(off, "Link").props.disabled).toBe(true);
});

test("on Android a small action is Material's tonal pill, filled or text button in a 48 dp touch area", () => {
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const pill = draw(PillButton, {
      label: "Link",
      onPress: () => pressed.push("link"),
    });
    const [tonal] = nodes(pill, "FilledTonalButton");
    expect(tonal?.props.colors).toMatchObject({
      containerColor: env.theme.tokens.accent,
      contentColor: env.theme.colors.onTintContainer,
    });
    // Material's own height, in a host at least 48 dp tall and as wide as its label, and a tap on the margin presses it too.
    expect(modifiersOf(tonal!)).toEqual([]);
    expect(nodes(pill, "ComposeHost")[0]?.props).toMatchObject({
      matchContents: { horizontal: true, vertical: true },
      style: [undefined, undefined, { minHeight: 48 }],
    });
    const [box] = nodes(pill, "Box");
    (
      modifiersOf(box!).find((modifier) => modifier.$type === "clickable")
        ?.eventListener as () => void
    )();
    (tonal?.props.onClick as () => void)();
    expect(pressed).toEqual(["link", "link"]);
    const filled = draw(PillButton, {
      variant: "filled",
      label: "Refine",
      onPress: noop,
    });
    expect(nodes(filled, "ComposeButton")[0]?.props.colors).toMatchObject({
      containerColor: env.theme.tokens.primary,
      contentColor: env.theme.colors.onTint,
    });
    expect(modifiersOf(nodes(filled, "ComposeButton")[0]!)).toEqual([]);
    const quiet = draw(PillButton, {
      variant: "text",
      label: "Copy code",
      onPress: noop,
    });
    expect(nodes(quiet, "TextButton")[0]?.props.colors).toMatchObject({
      contentColor: env.theme.colors.tint,
    });
    const off = draw(PillButton, {
      label: "Link",
      disabled: true,
      onPress: noop,
    });
    expect(nodes(off, "FilledTonalButton")[0]?.props.enabled).toBe(false);
    expect(pressable(off, "Link").props.disabled).toBe(true);
  }
});

test("an Android small action draws its icon once the Material Symbol is drawn", async () => {
  useThemeKind("android");
  env.system.os = "android";
  env.native.drawn.length = 0;
  try {
    const shown = mount(PillButton, {
      label: "Link",
      icon: "add",
      onPress: noop,
    });
    expect(nodes(shown.tree, "ComposeIcon")).toHaveLength(0);
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    shown.flush();
    expect(env.native.drawn).toHaveLength(1);
    expect(env.native.drawn[0]).toMatchObject({ symbol: "add", size: 14 });
    const [icon] = nodes(shown.tree, "ComposeIcon");
    expect(icon?.props.size).toBe(14);
    expect(text(shown.tree)).toBe("Link");
    shown.unmount();
  } finally {
    env.system.os = "ios";
  }
});

test("a small action takes its place from the screen and never draws a shadow or border", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(PillButton, {
      label: "Link",
      onPress: noop,
      layout: { alignSelf: "center" },
    });
    expect(decorations(tree)).toEqual([]);
    const host = nodes(
      tree,
      kind.startsWith("ios") ? "SwiftHost" : "ComposeHost",
    );
    expect(host[0]?.props.style).toContainEqual({ alignSelf: "center" });
  }
});
