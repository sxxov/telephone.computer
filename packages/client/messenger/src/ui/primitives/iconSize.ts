import { useWindowDimensions } from "react-native";
import { fixedGlyph, glyphMetrics, type GlyphMetrics } from "../theme/glyph";
import { marks } from "../theme/marks";
import type { IconRole } from "../theme/sizes";
import type { Theme } from "../theme/theme";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";

export type { IconRole };

/**
 * A glyph inside an avatar of a size role (`theme/marks.ts`): a Space's
 * glyph, or the glyph of a corner mark (the (+) and the remove mark). Kit
 * only: the identity components draw them.
 */
type AvatarGlyph = {
  avatar: keyof Theme["size"]["avatar"];
  part: "glyph" | "corner";
};

/**
 * A glyph that fills a box of its own: an illustration's piece
 * (`patterns/art` fits its discs to the phone's width, so a glyph is a share
 * of its disc) or a checkbox's tick (the box is a theme constant). It scales
 * with its box, not the text, so it keeps its size at every text size. Kit only.
 */
type Fitted = { fits: number };

/**
 * An icon's size (ui-library.md §5.5, §0 R-11): a role, a glyph inside an
 * avatar, or a glyph that fits a box of its own. Beside words it is the role named for
 * the words' type style; on its own, a standalone role (`theme/sizes.ts`).
 */
export type IconSize = IconRole | AvatarGlyph | Fitted;

/**
 * What an icon of a size is drawn at, at a font scale: the square it takes and
 * the size its symbol is asked for (`glyphMetrics`). A glyph inside an avatar
 * and one that fits a box of its own keep their size at every text size.
 */
export function iconMetrics(
  theme: r<Theme>,
  size: IconRole | r<AvatarGlyph | Fitted>,
  fontScale: number,
): GlyphMetrics {
  if (typeof size === "string") return glyphMetrics(theme, size, fontScale);
  if ("fits" in size) return fixedGlyph(theme, size.fits, fontScale);
  const avatar = marks(theme).avatar[size.avatar];
  return fixedGlyph(
    theme,
    size.part === "corner" ? avatar.cornerGlyph : avatar.glyph,
    fontScale,
  );
}

/** The weights an SF Symbol is drawn at. */
type SymbolWeight = "regular" | "medium" | "semibold" | "bold" | "heavy";

/**
 * The weight of a symbol beside words in a weight (AD0-9, AD2-4, AD3-1): one
 * step heavier than the words, at every weight. A symbol is an outline, and one
 * drawn at the words' own weight reads thinner than the letters beside it,
 * a hairline at the regular weight ("Shared by Mei") as a thin one beside a
 * semibold label; so regular words take a medium symbol, as a medium label
 * takes semibold, semibold takes bold, and bold heavy. This is the one
 * mapping: SwiftUI views set it as the symbol's font (`symbolFont`,
 * `standaloneFont` in `symbols.ts`) and `Icon` draws it through `viewWeight`.
 */
export function symbolWeight(
  label: "regular" | "medium" | "semibold" | "bold",
): SymbolWeight {
  const steps = {
    regular: "medium",
    medium: "semibold",
    semibold: "bold",
    bold: "heavy",
  } as const;
  return steps[label];
}

/**
 * The weight of a symbol on its own on iOS (ui.md 6.10, AD2-4): an icon
 * button's glyph, a row's leading glyph and a selection mark are drawn alike,
 * the step a symbol beside regular words takes, so the Fill arrow of a
 * suggestion, its chevron and the same arrow in the reply sheet are one stroke.
 */
export const STANDALONE_WEIGHT: SymbolWeight = symbolWeight("regular");

/**
 * The weight of the magnifier in a search field (AD4-4): the system field's
 * own, measured at 1.5 pt of stroke on 16.3 pt of ink, the SwiftUI regular
 * weight at the field's size. Lighter than a standalone symbol (a field's
 * glyph is a quiet mark in front of its placeholder, not a control), and the
 * bar's field and the field drawn in a sheet or above a list match.
 */
const FIELD_WEIGHT: SymbolWeight = "regular";

/**
 * The weight `Icon` asks expo-symbols' `SymbolView` for, to draw a symbol of
 * `weight` (`symbolWeight`, `STANDALONE_WEIGHT`). `SymbolView` draws the
 * symbol from a 17 pt configuration fitted into its square, and its strokes
 * come out one weight step lighter than SwiftUI's at the same weight and size
 * (measured on the iOS 27 Simulator, a checkmark from 11 to 22 pt: 1.9 pt at
 * semibold in `SymbolView` against 1.9 pt at medium in SwiftUI at 15 pt, 2.75
 * against 2.75 at 22 pt). A step heavier makes the glyph `Icon` draws and the
 * one a SwiftUI view draws the same stroke (AD3-1).
 *
 * @public Read by `iconWeight` here, and by the symbol weight tests directly.
 */
export function viewWeight(weight: SymbolWeight): SymbolWeight {
  const steps = {
    regular: "medium",
    medium: "semibold",
    semibold: "bold",
    bold: "heavy",
    heavy: "heavy",
  } as const;
  return steps[weight];
}

/**
 * The weight an SF Symbol of a size is drawn at on iOS (ui.md 6.10, AD0-9,
 * AD2-4, AD3-1): beside words, one step heavier than those words' type style
 * (`symbolWeight`; two steps in front of regular words, below), or than their
 * strong weight when the symbol sits beside a name in it (`strong`: a plan's
 * glyph beside the plan's semibold name); on its own, the standalone weight; a
 * search field's magnifier, the system field's; inside an avatar or a box of
 * its own, the symbol's own (undefined). All through `viewWeight`, as
 * `SymbolView` draws.
 * Android's Material Symbols are drawn from one weight of the font.
 */
export function iconWeight(
  theme: r<Pick<Theme, "platform" | "size">>,
  size: IconRole | r<AvatarGlyph | Fitted>,
  strong = false,
): SymbolWeight | undefined {
  if (theme.platform !== "ios" || typeof size !== "string") return undefined;
  if (size === "field") return viewWeight(FIELD_WEIGHT);
  const spec = theme.size.icon[size];
  if (spec.kind === "text") {
    const words = nativeFont(spec.style, "ios", { strong }).weight;
    // A subordinate glyph at the end of a row of words takes the words' own stem (OWN-5), never a step more.
    if (spec.stem === true) return viewWeight(symbolWeight(words));
    // A mark in front of regular words (a check before a point, a person before a name) takes one step more, in
    // `viewWeight`'s terms bold, the SwiftUI semibold: an outline symbol's stroke at the words' own weight is 17 % thinner
    // than their stems (0.98 pt against 1.20 pt for a person at 15 pt), and one step above only matched them,
    // so these marks still read as hairlines beside the letters (AD3-1).
    return words === "regular"
      ? viewWeight(viewWeight(symbolWeight(words)))
      : viewWeight(symbolWeight(words));
  }
  return viewWeight(strong ? symbolWeight("semibold") : STANDALONE_WEIGHT);
}

/**
 * The square a glyph of a size takes, at the text size now on the device: for
 * a kit piece that draws a glyph that is not an `Icon` (a network's logo beside
 * words) at the same size.
 */
export function useGlyphBox(size: IconRole): number {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return iconMetrics(theme, size, fontScale).box;
}

/**
 * How far a role's glyph has grown from its size at the default text size:
 * for a kit piece drawn around it that must grow with it (a ticked
 * checkbox's box, beside the unticked one's symbol).
 */
export function useGlyphGrowth(role: IconRole): number {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    iconMetrics(theme, role, fontScale).box / iconMetrics(theme, role, 1).box
  );
}

/**
 * The side of an icon button's circle at the text size now on the device
 * (UL-72, T14): its size token (44 pt, 32 pt small) grown by what its glyph has
 * grown, so the glyph keeps its share of the circle (about a half) at every text
 * size and never nears the rim. At the default text size, and below it, it is the
 * token itself, so nothing moves there. Kit only: the glass circle iOS draws for
 * an icon button and a menu's icon trigger (Android's module draws its circle and
 * its glyph at one token size); the touch target is never a visual size.
 */
export function useIconButtonSide(
  role: "iconButton" | "iconButtonSmall",
): number {
  const theme = useTheme();
  return theme.size.control[role] * useGlyphGrowth(role);
}
