import { expect, test } from "bun:test";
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
  ANDROID_TYPE_STYLES,
  barTitleFonts,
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
  const scale = new Set([34, 28, 22, 20, 17, 15, 13, 11]);
  for (const name of STYLES) {
    const style = IOS_TYPE_STYLES[name];
    // The display number is the one size past the system's scale (AD0-14): React Native grows it on the Large
    // Title ramp, and a SwiftUI host draws the same size fixed, for SwiftUI has no text style past Large Title.
    if (name === "display") {
      expect(style.ramp).toBe("largeTitle");
      expect(style.swiftUI).toEqual({
        size: style.rn.fontSize,
        weight: "bold",
      });
      expect(style.rn.fontSize).toBeGreaterThan(34);
    } else {
      const { swiftUI } = style;
      if (!("textStyle" in swiftUI))
        throw new Error(`${name} has no text style`);
      const { textStyle } = swiftUI;
      expect<string | undefined>(style.ramp).toBe(
        textStyle in SAME_RAMP
          ? SAME_RAMP[textStyle as keyof typeof SAME_RAMP]
          : textStyle,
      );
      expect(scale.has(style.rn.fontSize), name).toBe(true);
    }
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
      lineBreak: android.compose.typography.startsWith("body")
        ? "paragraph"
        : "heading",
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
    lineBreak: "heading",
  });
  expect(nativeFont("caption", "ios")).toEqual({
    textStyle: "footnote",
    weight: "regular",
  });
});

test("a big number is a display: about twice the screen title and the largest style, on both platforms (AD0-14)", () => {
  for (const styles of [IOS_TYPE_STYLES, ANDROID_TYPE_STYLES]) {
    const display = styles.display.rn.fontSize;
    const title = styles.screenTitle.rn.fontSize;
    expect(display / title).toBeGreaterThanOrEqual(1.6);
    expect(display / title).toBeLessThanOrEqual(2.1);
    for (const name of STYLES)
      if (name !== "display")
        expect(styles[name].rn.fontSize).toBeLessThan(display);
  }
  expect(ANDROID_TYPE_STYLES.display.compose.typography).toBe("displayLarge");
});

/** Material 3's tracking per typography, in sp, as Compose draws text. */
const M3_TRACKING: Record<string, number> = {
  displayLarge: -0.25,
  headlineMedium: 0,
  titleLarge: 0,
  titleMedium: 0.15,
  titleSmall: 0.1,
  bodyLarge: 0.5,
  bodyMedium: 0.25,
  bodySmall: 0.4,
  labelLarge: 0.1,
  labelSmall: 0.5,
};

test("one tracking per style and renderer (AD0-12): iOS sets none, so the system font's own stands; Android sets M3's, so React Native and Compose draw a style alike", () => {
  for (const name of STYLES) {
    expect(IOS_TYPE_STYLES[name].rn.letterSpacing, name).toBe(0);
    const android = ANDROID_TYPE_STYLES[name];
    const tracking = M3_TRACKING[android.compose.typography];
    expect(tracking, name).toBeDefined();
    expect(android.rn.letterSpacing, name).toBe(tracking ?? Number.NaN);
  }
});

test("an iOS section header is the native grouped list's, Title 3 bold, set above a row's title; Android's is titleSmall, quieter than its rows (AD0-15)", () => {
  const header = IOS_TYPE_STYLES.sectionHeader;
  expect(header.swiftUI).toEqual({ textStyle: "title3", weight: "bold" });
  expect(header.rn).toMatchObject({ fontSize: 20, fontWeight: "700" });
  expect(header.rn.fontSize).toBeGreaterThan(
    IOS_TYPE_STYLES.rowTitle.rn.fontSize,
  );
  expect(ANDROID_TYPE_STYLES.sectionHeader.rn.fontSize).toBeLessThan(
    ANDROID_TYPE_STYLES.rowTitle.rn.fontSize,
  );
});

test("the bar's titles grow with Dynamic Type on iOS (AD0-107): the large title on Large Title's ramp, the inline one on Headline's up to the largest standard size; Android's collapsed title is the title role in sp, so it grows with the system font as the rows do (UL-73-SPACE-4)", () => {
  // The toolbar takes the size in sp, whatever the scale: the same role at every scale (a toolbar left to its default drew 16 dp at 2.0).
  expect(barTitleFonts("android", 1.5).title).toEqual({
    fontSize: ANDROID_TYPE_STYLES.heading.rn.fontSize,
    fontWeight: ANDROID_TYPE_STYLES.heading.rn.fontWeight,
  });
  expect(barTitleFonts("android", 2)).toEqual(barTitleFonts("android", 1));
  expect(barTitleFonts("ios", 1)).toEqual({
    title: { fontSize: 17, fontWeight: "600" },
    largeTitle: { fontSize: 34, fontWeight: "700" },
  });
  // The largest standard size (xxxLarge), and the largest accessibility size.
  expect(barTitleFonts("ios", 1.353).largeTitle.fontSize).toBe(40);
  expect(barTitleFonts("ios", 1.353).title.fontSize).toBe(23);
  expect(barTitleFonts("ios", 3.571).largeTitle.fontSize).toBe(60);
  expect(barTitleFonts("ios", 3.571).title.fontSize).toBe(23);
  expect(barTitleFonts("ios", 0.823).largeTitle.fontSize).toBe(31);
  // It never shrinks as the text grows, and stays within the large title's own cap.
  let last = 0;
  for (const scale of [0.823, 0.941, 1, 1.118, 1.235, 1.786, 2.643, 3.571]) {
    const size = barTitleFonts("ios", scale).largeTitle.fontSize;
    expect(size).toBeGreaterThanOrEqual(last);
    expect(size).toBeLessThanOrEqual(
      IOS_TYPE_STYLES.screenTitle.rn.fontSize *
        IOS_TYPE_STYLES.screenTitle.rn.maxFontSizeMultiplier,
    );
    last = size;
  }
});

test("one spacing scale, the same on both platforms", () => {
  expect(Object.values(SPACING).sort((a, b) => a - b)).toEqual([
    0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40,
  ]);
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

test("icons are sized by role per platform: beside words they are 1em of the words' style, on their own one standalone size (C142)", () => {
  const beside = [
    "body",
    "supporting",
    "caption",
    "micro",
    "button",
    "smallButton",
  ];
  const alone = ["iconButton", "iconButtonSmall", "field", "row", "hero"];
  for (const theme of [IOS, ANDROID]) {
    expect(Object.keys(theme.size.icon).sort()).toEqual(
      [...beside, ...alone, "trailing"].sort(),
    );
    // A trailing action glyph (OWN-5): a share of body's em that draws the arrow's ink at about 0.6em (an SF Symbol
    // fills more of its box than a Material Symbol), at the words' own stem.
    expect(theme.size.icon.trailing).toEqual({
      kind: "text",
      style: "body",
      scale: theme === IOS ? 0.78 : 1.06,
      stem: true,
    });
    // A glyph beside words follows the style it is named for, on both platforms.
    for (const role of beside)
      expect(theme.size.icon[role as keyof typeof theme.size.icon]).toEqual({
        kind: "text",
        style: role as never,
      });
    for (const role of alone)
      expect(theme.size.icon[role as keyof typeof theme.size.icon].kind).toBe(
        "alone",
      );
  }
  // One standalone size per platform for buttons, bars and a row's glyph; a small icon button and the hero keep theirs.
  const glyphs = (theme: r<typeof IOS>) =>
    Object.fromEntries(
      alone.map((role) => [
        role,
        (
          theme.size.icon[role as keyof typeof theme.size.icon] as {
            glyph: number;
          }
        ).glyph,
      ]),
    );
  // `field`: the magnifier of a search field, drawn at the system field's 16.3 pt of ink (AD4-4), inside the 22 pt column.
  expect(glyphs(IOS)).toEqual({
    iconButton: 22,
    iconButtonSmall: 17,
    field: 20.4,
    row: 22,
    hero: 28,
  });
  expect(glyphs(ANDROID)).toEqual({
    iconButton: 24,
    iconButtonSmall: 20,
    field: 24,
    row: 24,
    hero: 32,
  });
  for (const theme of [IOS, ANDROID]) {
    const { hero, row } = glyphs(theme);
    expect(hero ?? 0).toBeLessThan(theme.size.tile.hero);
    expect(row ?? 0).toBeLessThan(theme.size.tile.row);
  }
  // `bar`: the person's own avatar as a bar button, as large as a glass bar button on iOS, M3's 32 dp on Android.
  expect(IOS.size.avatar).toEqual({
    chatRow: 52,
    list: 40,
    inline: 36,
    header: 96,
    strip: 52,
    bar: 44,
  });
  expect(ANDROID.size.avatar.chatRow).toBe(56);
  expect(ANDROID.size.avatar.bar).toBe(32);
});

test("an inset shape's radius is the outer radius minus the inset, never below square", () => {
  expect(concentric(18, 3)).toBe(15);
  expect(concentric(6, 3)).toBe(3);
  expect(concentric(2, 6)).toBe(0);
  // iOS has one card radius, the timeline's cards included (AD0-17); its inner row corner is concentric at the card inset.
  expect(IOS.radius.inlineCard).toBe(IOS.radius.card);
  expect(IOS.radius.inlineCardInner).toBe(12);
  // Controls and pills are capsules on both platforms; a bubble's corners are the same on both.
  for (const theme of [IOS, ANDROID]) {
    expect(theme.radius.control).toBeGreaterThanOrEqual(theme.size.hit);
    expect(theme.radius.chip).toBe(theme.radius.control);
    expect([theme.radius.bubble, theme.radius.bubbleJoined]).toEqual([18, 6]);
    expect(theme.radius.bubbleJoined).toBe(theme.radius.bubbleJoined);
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

test("one corner helper draws a shape in a group: the list's segments come from it (Material's menu draws its own items, UL-14)", () => {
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
      expect(cornerStyle(radii)).toMatchObject({
        borderTopLeftRadius: top,
        borderBottomRightRadius: bottom,
      });
      expect(composeCorners(radii)).toEqual({
        topStart: top,
        topEnd: top,
        bottomStart: bottom,
        bottomEnd: bottom,
      });
    }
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
