import { SPACING } from "./layout";
import {
  ANDROID_TYPE_STYLES,
  IOS_TYPE_STYLES,
  type DynamicTypeRamp,
  type FontWeight,
  type TextStyleRole,
  type TypeStyle,
  type TypeStyleName,
} from "./typeStyles";

export type { DynamicTypeRamp, FontWeight, TypeStyle };
export { ANDROID_RADII, IOS_RADII, type Radii } from "./radius";
export { ANDROID_SIZES, IOS_SIZES, type Sizes } from "./sizes";

/**
 * @deprecated Theme v1's text roles, kept until UL-30 so every screen builds.
 * Each resolves to a type style (`typeStyles.ts`), so it draws what the style
 * draws; kit components name the styles (`theme.textStyle`).
 */
export type TextRole =
  | "display"
  | "largeTitle"
  | "tab"
  | "title"
  | "headline"
  | "body"
  | "callout"
  | "caption"
  | "micro";

/**
 * The style each role resolves to. `headline` was a name in a row (Headline
 * on iOS, titleMedium on Android): the row title in its strong weight, which
 * is the same size and weight on both platforms.
 */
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

function styleOf(
  styles: r<Record<TypeStyleName, TextStyleRole>>,
  role: TextRole,
): TypeStyle {
  const style = styles[STYLE_OF[role]];
  return role === "headline"
    ? { ...style.rn, fontWeight: style.strong }
    : { ...style.rn };
}

function typeOf(
  styles: r<Record<TypeStyleName, TextStyleRole>>,
): Record<TextRole, TypeStyle> {
  const roles = Object.keys(STYLE_OF) as TextRole[];
  return Object.fromEntries(
    roles.map((role: TextRole) => [role, styleOf(styles, role)]),
  ) as Record<TextRole, TypeStyle>;
}

/** @deprecated The weight a role takes when a screen asks for `strong`; a style carries its own. */
export const STRONG_WEIGHT: FontWeight = "600";

/** @deprecated Read `theme.textStyle`. */
export const IOS_TYPE: Record<TextRole, TypeStyle> = typeOf(IOS_TYPE_STYLES);
/** @deprecated Read `theme.textStyle`. */
export const ANDROID_TYPE: Record<TextRole, TypeStyle> =
  typeOf(ANDROID_TYPE_STYLES);

/** @deprecated The iOS text style each role grows with; read `theme.textStyle[style].ramp`. */
export const IOS_RAMP: Record<TextRole, DynamicTypeRamp> = Object.fromEntries(
  (Object.keys(STYLE_OF) as TextRole[]).map((role: TextRole) => [
    role,
    IOS_TYPE_STYLES[STYLE_OF[role]].ramp,
  ]),
) as Record<TextRole, DynamicTypeRamp>;

/** @deprecated Spacing steps of theme v1, each a step of the scale (`SPACING`); kit components read the layout roles. */
export const SPACE = {
  xs: SPACING[1],
  sm: SPACING[2],
  md: SPACING[3],
  lg: SPACING[4],
  xl: SPACING[5],
  xxl: SPACING[6],
  xxxl: SPACING[8],
} as const;
