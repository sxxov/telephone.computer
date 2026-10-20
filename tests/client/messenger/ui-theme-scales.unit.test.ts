import { expect, test } from "bun:test";
import {
  LIST,
  MENU,
  menuItemCorners,
  segmentCorners,
} from "../../../packages/client/messenger/src/ui/theme/expressive";
import { iosLayoutMargin } from "../../../packages/client/messenger/src/ui/theme/iosLayout";
import {
  SPACING,
  screenMargin,
} from "../../../packages/client/messenger/src/ui/theme/layout";
import {
  composeCorners,
  concentric,
  cornerStyle,
  corners,
  innerCorners,
  segmentRadii,
} from "../../../packages/client/messenger/src/ui/theme/radius";
import {
  ANDROID_TYPE,
  IOS_RAMP,
  IOS_TYPE,
  SPACE,
  type TextRole,
} from "../../../packages/client/messenger/src/ui/theme/scale";
import {
  ANDROID_TYPE_STYLES,
  IOS_TYPE_STYLES,
  nativeFont,
  type TypeStyleName,
} from "../../../packages/client/messenger/src/ui/theme/typeStyles";
import { themeOf } from "./ui.support";

// Theme v2's scales (ui-library.md §5.5): type styles that carry their native
// twins, the spacing scale and layout roles, radius roles with one corner
// helper, size roles and the touch target.

const STYLES = Object.keys(IOS_TYPE_STYLES) as TypeStyleName[];
const IOS = themeOf("ios");
const ANDROID = themeOf("android");

test("the type styles are the RFC's twelve, on both platforms, and the theme hands each platform its own", () => {
  expect<string[]>([...STYLES].sort()).toEqual(
    [
      "screenTitle",
      "heading",
      "display",
      "sectionHeader",
      "rowTitle",
      "body",
      "supporting",
      "button",
      "smallButton",
      "caption",
      "micro",
      "tabLabel",
    ].sort(),
  );
  expect(Object.keys(ANDROID_TYPE_STYLES).sort()).toEqual([...STYLES].sort());
  expect(IOS.textStyle).toBe(IOS_TYPE_STYLES);
  expect(ANDROID.textStyle).toBe(ANDROID_TYPE_STYLES);
});

test("iOS text grows with the Dynamic Type style its SwiftUI twin names, on the system's sizes; Android has no ramp and scales sp", () => {
  const SAME_RAMP = { title: "title1", caption: "caption1" } as const;
  const scale = new Set([34, 28, 22, 17, 15, 13, 11]);
  for (const name of STYLES) {
    const style = IOS_TYPE_STYLES[name];
    const textStyle = style.swiftUI.textStyle;
    expect<string | undefined>(style.ramp).toBe(
      textStyle in SAME_RAMP
        ? SAME_RAMP[textStyle as keyof typeof SAME_RAMP]
        : textStyle,
    );
    expect(scale.has(style.rn.fontSize)).toBe(true);
    expect(style.rn.lineHeight).toBeGreaterThan(style.rn.fontSize);
    expect(ANDROID_TYPE_STYLES[name].ramp).toBeUndefined();
  }
  expect(IOS_TYPE_STYLES.screenTitle.rn).toMatchObject({
    fontSize: 34,
    lineHeight: 41,
    fontWeight: "700",
  });
  expect(IOS_TYPE_STYLES.rowTitle.rn).toMatchObject({
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "400",
  });
  expect(ANDROID_TYPE_STYLES.rowTitle.compose.typography).toBe("bodyLarge");
  expect(ANDROID_TYPE_STYLES.screenTitle.compose.typography).toBe(
    "headlineMedium",
  );
  // A compact style stops growing sooner than body text.
  for (const styles of [IOS_TYPE_STYLES, ANDROID_TYPE_STYLES])
    for (const name of ["display", "micro", "tabLabel"] as const)
      expect(styles[name].rn.maxFontSizeMultiplier).toBeLessThan(
        styles.body.rn.maxFontSizeMultiplier,
      );
});

test("strong is a heavier weight of the same style, never another size", () => {
  for (const styles of [IOS_TYPE_STYLES, ANDROID_TYPE_STYLES])
    for (const name of STYLES) {
      const weight = Number(styles[name].rn.fontWeight);
      const strong = Number(styles[name].strong);
      // A bold style (a large title) is already as heavy as the scale goes.
      if (weight >= 700) expect(strong).toBe(700);
      else expect(strong).toBeGreaterThan(weight);
    }
  // A person's or chat's name: Body semibold on iOS, M3's emphasized bodyLarge on Android.
  expect(IOS_TYPE_STYLES.rowTitle.strong).toBe("600");
  expect(ANDROID_TYPE_STYLES.rowTitle.strong).toBe("500");
});

test("a native host's text names the same style: SwiftUI's text style and weight, Compose's typography and weight", () => {
  for (const name of STYLES) {
    const ios = IOS_TYPE_STYLES[name];
    const android = ANDROID_TYPE_STYLES[name];
    expect(nativeFont(name, "ios")).toEqual(ios.swiftUI);
    expect(nativeFont(name, "android")).toEqual({
      typography: android.compose.typography,
      fontWeight: android.rn.fontWeight,
    });
    expect(nativeFont(name, "android", { strong: true }).fontWeight).toBe(
      android.strong,
    );
    expect(nativeFont(name, "ios", { strong: true }).weight).toBe(
      ios.strong === "700" ? "bold" : "semibold",
    );
  }
  expect(nativeFont("sectionHeader", "android")).toEqual({
    typography: "titleSmall",
    fontWeight: "500",
  });
  expect(nativeFont("caption", "ios")).toEqual({
    textStyle: "footnote",
    weight: "regular",
  });
});

test("theme v1's text roles resolve to the styles, so old screens draw the new scale", () => {
  const STYLE_OF: Record<TextRole, TypeStyleName> = {
    display: "display",
    largeTitle: "screenTitle",
    tab: "tabLabel",
    title: "heading",
    headline: "rowTitle",
    body: "body",
    callout: "supporting",
    caption: "caption",
    micro: "micro",
  };
  for (const [types, styles] of [
    [IOS_TYPE, IOS_TYPE_STYLES],
    [ANDROID_TYPE, ANDROID_TYPE_STYLES],
  ] as const)
    for (const [role, name] of Object.entries(STYLE_OF) as [
      TextRole,
      TypeStyleName,
    ][])
      expect(types[role]).toEqual(
        // `headline` was a name in a row: the row title, strong.
        role === "headline"
          ? { ...styles[name].rn, fontWeight: styles[name].strong }
          : styles[name].rn,
      );
  for (const [role, name] of Object.entries(STYLE_OF) as [
    TextRole,
    TypeStyleName,
  ][])
    expect(IOS_RAMP[role]).toBe(IOS_TYPE_STYLES[name].ramp!);
  expect(IOS.type).toBe(IOS_TYPE);
  expect(IOS.ramp).toBe(IOS_RAMP);
  expect(ANDROID.ramp).toEqual({});
});

test("one spacing scale; theme v1's steps are steps of it", () => {
  expect(Object.values(SPACING).sort((a, b) => a - b)).toEqual([
    0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40,
  ]);
  for (const value of Object.values(SPACE))
    expect(Object.values(SPACING)).toContain(value);
  expect(IOS.spacing).toBe(SPACING);
  expect(ANDROID.spacing).toBe(SPACING);
});

test("the layout roles name the same decisions on both platforms, and the header's are the same numbers", () => {
  expect(Object.keys(IOS.layout).sort()).toEqual(
    Object.keys(ANDROID.layout).sort(),
  );
  for (const role of [
    "headerTitleToControl",
    "headerControlGap",
    "headerToList",
    "item",
    "actionArea",
    "fieldToList",
  ] as const)
    expect(IOS.layout[role]).toBe(ANDROID.layout[role]);
  // A field and the list it feeds are joined (R3-53).
  expect(IOS.layout.fieldToList).toBe(0);
  // M3's segments are 2 dp apart; an iOS group is joined.
  expect(ANDROID.layout.segmentGap).toBe(2);
  expect(IOS.layout.segmentGap).toBe(0);
});

test("the screen margin is the platform's layout margin: on iPhone 16 for lists and 20 for titles, 20 on the widest; Android 16, and 24 from 600 dp", () => {
  const ios = IOS.layout.screenMargins;
  const android = ANDROID.layout.screenMargins;
  expect(screenMargin(ios, 390)).toEqual({ list: 16, title: 20 });
  expect(screenMargin(ios, 430)).toEqual({ list: 20, title: 20 });
  expect(screenMargin(android, 412)).toEqual({ list: 16, title: 16 });
  expect(screenMargin(android, 600)).toEqual({ list: 24, title: 24 });
  // The v1 helper is the list margin.
  for (const width of [375, 390, 414, 430])
    expect(iosLayoutMargin(width)).toBe(screenMargin(ios, width).list);
});

test("the touch target is 44 pt on iOS and 48 dp on Android, and no control is drawn larger than its role says", () => {
  expect(IOS.size.hit).toBe(44);
  expect(ANDROID.size.hit).toBe(48);
  expect(themeOf("android-dark").size.hit).toBe(48);
  // The icon button is 44 pt on iOS and 40 dp in a 48 dp target on Android; the search field is 48 dp (R-6).
  expect(IOS.size.control.iconButton).toBe(44);
  expect(ANDROID.size.control.iconButton).toBe(40);
  expect(ANDROID.size.control.search).toBe(48);
  for (const theme of [IOS, ANDROID]) {
    expect(theme.size.control.chip).toBe(32);
    expect(theme.size.control.iconButton).toBeLessThanOrEqual(theme.size.hit);
    const { small, medium, large } = theme.size.control.button;
    expect(small).toBeLessThan(medium);
    expect(medium).toBeLessThan(large);
  }
});

test("icons are sized by role per platform: iOS symbols grow with a text style, Android's are fixed dp at 24, 20 and 18", () => {
  const roles = ["inline", "row", "button", "buttonSmall", "chip", "hero"];
  for (const theme of [IOS, ANDROID])
    expect(Object.keys(theme.size.icon).sort()).toEqual([...roles].sort());
  for (const icon of Object.values(ANDROID.size.icon))
    expect(icon.scale).toBeUndefined();
  expect(ANDROID.size.icon.button.glyph).toBe(24);
  expect(ANDROID.size.icon.buttonSmall.glyph).toBe(20);
  expect(ANDROID.size.icon.chip.glyph).toBe(18);
  // Beside text an SF Symbol takes that text's scale; a hero glyph sits in its tile.
  for (const role of [
    "inline",
    "row",
    "button",
    "buttonSmall",
    "chip",
  ] as const)
    expect(IOS.size.icon[role].scale).toBeDefined();
  for (const theme of [IOS, ANDROID]) {
    expect(theme.size.icon.hero.glyph).toBeLessThan(theme.size.tile.hero);
    expect(theme.size.icon.row.glyph).toBeLessThan(theme.size.tile.row);
  }
  expect(IOS.size.avatar).toEqual({
    chatRow: 52,
    list: 40,
    inline: 36,
    header: 96,
    strip: 52,
  });
  expect(ANDROID.size.avatar.chatRow).toBe(56);
});

test("an inset shape's radius is the outer radius minus the inset, never below square", () => {
  expect(concentric(18, 3)).toBe(15);
  expect(concentric(6, 3)).toBe(3);
  expect(concentric(2, 6)).toBe(0);
  expect(IOS.radius.sheetInner).toBe(concentric(IOS.radius.sheet, 12));
  expect(IOS.radius.inlineCardInner).toBe(14);
  expect(ANDROID.radius.sheetInner).toBe(16);
  // Controls and pills are capsules on both platforms; a bubble's corners are the same on both.
  for (const theme of [IOS, ANDROID]) {
    expect(theme.radius.control).toBeGreaterThanOrEqual(theme.size.hit);
    expect(theme.radius.chip).toBe(theme.radius.control);
    expect([theme.radius.bubble, theme.radius.bubbleJoined]).toEqual([18, 6]);
    expect(theme.radius.bubbleTight).toBe(theme.radius.bubbleJoined);
  }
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

test("one corner helper draws a shape in a group: the list's segments, the menu's items and theme v1's helpers all come from it", () => {
  const { segmentOuter, segmentInner } = ANDROID.radius;
  expect([segmentOuter, segmentInner]).toEqual([16, 4]);
  for (const count of [1, 2, 3])
    for (let index = 0; index < count; index++) {
      const segment = { index, count };
      const radii = segmentRadii(segment, segmentOuter, segmentInner);
      const top = index === 0 ? segmentOuter : segmentInner;
      const bottom = index === count - 1 ? segmentOuter : segmentInner;
      expect(radii).toEqual(
        corners({
          topLeft: top,
          topRight: top,
          bottomRight: bottom,
          bottomLeft: bottom,
        }),
      );
      expect(segmentCorners(segment)).toEqual(cornerStyle(radii));
      expect(composeCorners(radii)).toEqual({
        topStart: top,
        topEnd: top,
        bottomStart: bottom,
        bottomEnd: bottom,
      });
      // A menu item is medium at the container's edge and when picked, extra small elsewhere.
      expect(menuItemCorners(segment, true)).toEqual(
        composeCorners(corners(MENU.outer)),
      );
      expect(menuItemCorners(segment, false)).toEqual(
        composeCorners(segmentRadii(segment, MENU.outer, MENU.item)),
      );
    }
  expect(LIST).toMatchObject({ gap: 2, outer: 16, inner: 4, groupGap: 24 });
});

test("motion is roles: M3's springs and the kit's few durations", () => {
  expect(IOS.motion).toBe(ANDROID.motion);
  expect(IOS.motion.spatial.default).toEqual({
    dampingRatio: 0.8,
    stiffness: 380,
  });
  for (const spring of Object.values(IOS.motion.effects))
    expect(spring.dampingRatio).toBe(1);
  expect(IOS.motion.duration.fade).toBeGreaterThan(0);
});
