import { expect, test } from "bun:test";
import {
  draw,
  env,
  modifierOf,
  nodes,
  useThemeKind,
  type Component,
} from "./ui.support";
import { kitModule, noop } from "./ui-kit.support";

// A menu's icon trigger on iOS is the same glass circle as the icon button beside it (UL-72, T14): at the largest text it
// grows with its glyph, as the icon button's circle does, so the two stay one size; a row's own material (the composer's)
// keeps the row's circle.

const overlays = await kitModule("overlays/index.ts");
const Menu = overlays.Menu as Component;

const MENU = {
  trigger: { kind: "icon", icon: "more", accessibilityLabel: "More" },
  items: [{ key: "mute", label: "Mute" }],
  onSelect: noop,
};

/** The circle the menu's trigger draws at a font scale: the frame of its glyph. */
function circleAt(fontScale: number): number {
  useThemeKind("ios");
  env.system.os = "ios";
  env.window = { width: 390, height: 800, fontScale };
  const [menu] = nodes(draw(Menu, MENU), "SwiftMenu");
  const trigger = draw(() => menu?.props.label, {});
  const frame = modifierOf(nodes(trigger, "SwiftImage")[0]!, "frame");
  expect(frame.width).toBe(frame.height);
  return frame.width as number;
}

test("a menu's icon trigger on iOS is the icon button's circle: the theme's size at the default text size, and grown with its glyph at larger sizes", () => {
  try {
    const regular = circleAt(1);
    expect(regular).toBe(env.theme.size.control.iconButton);
    expect(circleAt(0.8)).toBe(regular);
    expect(circleAt(1.2)).toBeCloseTo(regular * 1.2, 6);
    // The glyph is held to the compact cap, and the circle with it.
    expect(circleAt(3)).toBeCloseTo(regular * 1.35, 6);
  } finally {
    env.window = { width: 390, height: 800, fontScale: 1 };
  }
});
