import { expect, test } from "bun:test";
import { withAlpha } from "../../../packages/client/messenger/src/ui/theme/color";
import {
  ANDROID_COLORS,
  AVATAR_TINTS,
  IOS_COLORS,
  type Colors,
} from "../../../packages/client/messenger/src/ui/theme/palette";
import {
  concentric,
  cornerStyle,
  corners,
  innerCorners,
} from "../../../packages/client/messenger/src/ui/theme/radius";
import {
  ANDROID_TYPE,
  IOS_TYPE,
} from "../../../packages/client/messenger/src/ui/theme/scale";
import { selectTheme } from "../../../packages/client/messenger/src/ui/theme/theme";

// WCAG contrast of a text colour on a background; a translucent text colour is
// first laid over the background, as the screen draws it.
type Rgba = [number, number, number, number];

function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color);
  if (hex?.[1] !== undefined) {
    const value = Number.parseInt(hex[1], 16);
    return [value >> 16, (value >> 8) & 0xff, value & 0xff, 1];
  }
  const parts = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/u.exec(color);
  if (parts === null) throw new Error(`Cannot read ${color}`);
  return [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
    Number(parts[4]),
  ];
}

function luminance([red, green, blue]: r<Rgba>): number {
  const linear = (channel: number) => {
    const unit = channel / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

function contrast(foreground: string, background: string): number {
  const back = parse(background);
  const fore = parse(foreground);
  const laid: Rgba = [
    fore[0] * fore[3] + back[0] * (1 - fore[3]),
    fore[1] * fore[3] + back[1] * (1 - fore[3]),
    fore[2] * fore[3] + back[2] * (1 - fore[3]),
    1,
  ];
  const [light, dark] = [luminance(laid), luminance(back)].sort(
    (a: number, b: number) => b - a,
  );
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const TEXT_MIN = 4.5;

function readableOn(colors: r<Colors>, background: string): void {
  expect(contrast(colors.label, background)).toBeGreaterThanOrEqual(TEXT_MIN);
  expect(contrast(colors.labelSecondary, background)).toBeGreaterThanOrEqual(
    TEXT_MIN,
  );
  expect(contrast(colors.tint, background)).toBeGreaterThanOrEqual(TEXT_MIN);
  expect(contrast(colors.destructive, background)).toBeGreaterThanOrEqual(
    TEXT_MIN,
  );
  expect(contrast(colors.error, background)).toBeGreaterThanOrEqual(TEXT_MIN);
  expect(contrast(colors.warning, background)).toBeGreaterThanOrEqual(TEXT_MIN);
}

test("the platform picks the theme: iOS with or without glass, Android never with glass", () => {
  const glass = selectTheme("ios", true);
  const opaque = selectTheme("ios", false);
  const android = selectTheme("android", false);
  expect([glass.platform, glass.glass]).toEqual(["ios", true]);
  expect([opaque.platform, opaque.glass]).toEqual(["ios", false]);
  expect([android.platform, android.glass]).toEqual(["android", false]);
  // Glass available is no reason for Android to draw it.
  expect(selectTheme("android", true)).toBe(android);
  // Reduce Transparency changes the surfaces, not the colours or the metrics.
  expect(opaque.colors).toBe(glass.colors);
  expect(opaque.size).toBe(glass.size);
  expect(selectTheme("ios", true)).toBe(glass);
  expect(glass.colors.tint).toBe("#0B6F78");
  expect(android.colors.tint).toBe("#006971");
});

test("every text colour reads at 4.5:1 on the surfaces it sits on", () => {
  for (const colors of [IOS_COLORS, ANDROID_COLORS]) {
    for (const background of [
      colors.page,
      colors.pageList,
      colors.surface,
      colors.surfaceFloating,
      colors.surfaceSheet,
    ])
      readableOn(colors, background);
    expect(contrast(colors.onTint, colors.tint)).toBeGreaterThanOrEqual(
      TEXT_MIN,
    );
    expect(
      contrast(colors.onBubbleOut, colors.bubbleOut),
    ).toBeGreaterThanOrEqual(TEXT_MIN);
    expect(contrast(colors.onBubbleIn, colors.bubbleIn)).toBeGreaterThanOrEqual(
      TEXT_MIN,
    );
    expect(contrast(colors.onTonal, colors.tonal)).toBeGreaterThanOrEqual(
      TEXT_MIN,
    );
    expect(
      contrast(colors.onTintContainer, colors.tintContainer),
    ).toBeGreaterThanOrEqual(TEXT_MIN);
  }
  // The iOS chip is the tint at 12% over the page.
  expect(contrast(IOS_COLORS.tint, "#E6F0F1")).toBeGreaterThanOrEqual(TEXT_MIN);
});

test("what a bubble holds reads on it: a sender's name on the incoming bubble, the quote's name on its tint, the Image icon on the photo placeholder", () => {
  for (const colors of [IOS_COLORS, ANDROID_COLORS]) {
    for (const tint of AVATAR_TINTS)
      expect(contrast(tint.text, colors.bubbleIn)).toBeGreaterThanOrEqual(
        TEXT_MIN,
      );
    expect(contrast(colors.tint, colors.tintContainer)).toBeGreaterThanOrEqual(
      TEXT_MIN,
    );
    // A glyph is graphics, held to 3:1.
    expect(
      contrast(colors.labelSecondary, colors.photoPlaceholder),
    ).toBeGreaterThanOrEqual(3);
    expect(colors.photoPlaceholder).toBe("#D9E0E6");
    // The time on a photo is white on the dark pill laid over the placeholder.
    const [red, green, blue, alpha] = parse(colors.mediaScrim);
    const [baseRed, baseGreen, baseBlue] = parse(colors.photoPlaceholder);
    const lay = (top: number, base: number) =>
      Math.round(top * alpha + base * (1 - alpha))
        .toString(16)
        .padStart(2, "0");
    const mixed = `#${lay(red, baseRed)}${lay(green, baseGreen)}${lay(blue, baseBlue)}`;
    expect(contrast("#FFFFFF", mixed)).toBeGreaterThanOrEqual(TEXT_MIN);
  }
});

test("the avatar initials read on their tints, and the network glyphs show on their fills", () => {
  for (const tint of AVATAR_TINTS)
    expect(contrast(tint.text, tint.background)).toBeGreaterThanOrEqual(
      TEXT_MIN,
    );
  // A glyph is graphics, held to 3:1.
  for (const fill of Object.values(IOS_COLORS.network))
    expect(contrast("#FFFFFF", fill)).toBeGreaterThanOrEqual(3);
});

test("iOS text uses only the design's type scale, and compact roles stop growing sooner", () => {
  const scale = new Set([34, 28, 22, 17, 15, 13, 11]);
  for (const role of Object.values(IOS_TYPE)) {
    expect(scale.has(role.fontSize)).toBe(true);
    expect(role.lineHeight).toBeGreaterThan(role.fontSize);
  }
  expect(IOS_TYPE.largeTitle).toMatchObject({ fontSize: 34, lineHeight: 41 });
  expect(IOS_TYPE.body).toMatchObject({ fontSize: 17, lineHeight: 22 });
  for (const type of [IOS_TYPE, ANDROID_TYPE]) {
    expect(type.tab.maxFontSizeMultiplier).toBeLessThan(
      type.body.maxFontSizeMultiplier,
    );
    expect(type.micro.maxFontSizeMultiplier).toBeLessThan(
      type.body.maxFontSizeMultiplier,
    );
  }
});

test("an inset shape's radius is the outer radius minus the inset, never below square", () => {
  expect(concentric(18, 3)).toBe(15);
  expect(concentric(6, 3)).toBe(3);
  expect(concentric(2, 6)).toBe(0);
  expect(selectTheme("ios", true).radius.sheetInner).toBe(18);
  expect(selectTheme("ios", true).radius.inlineCardInner).toBe(14);
  expect(selectTheme("android", false).radius.sheetInner).toBe(16);
});

test("a photo in a bubble keeps concentric corners, and elsewhere stays small", () => {
  const bubble = corners({
    topLeft: 18,
    topRight: 18,
    bottomRight: 18,
    bottomLeft: 6,
  });
  const all = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;
  expect(innerCorners(bubble, 3, all, 8)).toEqual({
    topLeft: 15,
    topRight: 15,
    bottomRight: 15,
    bottomLeft: 3,
  });
  // A time pill shares only the photo's bottom-right corner; the others take
  // the small radius, but never more than the photo's own corner.
  const photo = innerCorners(bubble, 3, all, 8);
  expect(innerCorners(photo, 6, ["bottomRight"], 8)).toEqual({
    topLeft: 8,
    topRight: 8,
    bottomRight: 9,
    bottomLeft: 3,
  });
  expect(cornerStyle(corners({ topLeft: 4 }))).toEqual({
    borderTopLeftRadius: 4,
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomLeftRadius: 0,
  });
});

test("a tint at a given alpha is an rgba string, and a non-hex colour is refused", () => {
  expect(withAlpha("#0B6F78", 0.88)).toBe("rgba(11,111,120,0.88)");
  expect(withAlpha("#FFFFFF", 0)).toBe("rgba(255,255,255,0)");
  expect(() => withAlpha("rgba(0,0,0,1)", 0.5)).toThrow();
});
