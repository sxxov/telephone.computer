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

/** The weights an SF Symbol is drawn at beside words. */
type SymbolWeight = "regular" | "medium" | "semibold" | "bold" | "heavy";

/**
 * The weight of a symbol beside words in a weight (AD0-9, decided in round 1):
 * one step heavier than a semibold or bold label, because a symbol drawn at the
 * words' own weight reads thinner than the letters beside it; a regular or
 * medium label keeps the symbol at its own weight.
 */
export function symbolWeight(
  label: "regular" | "medium" | "semibold" | "bold",
): SymbolWeight {
  if (label === "semibold") return "bold";
  return label === "bold" ? "heavy" : label;
}

/**
 * The weight an SF Symbol of a size is drawn at on iOS (ui.md 6.10, AD0-9):
 * beside words, one step heavier than those words' type style when that is
 * semibold or bold (`symbolWeight`); on its own, or inside an avatar or a box
 * of its own, the symbol's own weight (undefined). Android's Material Symbols
 * are drawn from one weight of the font.
 */
export function iconWeight(
  theme: r<Pick<Theme, "platform" | "size">>,
  size: IconRole | r<AvatarGlyph | Fitted>,
): SymbolWeight | undefined {
  if (theme.platform !== "ios" || typeof size !== "string") return undefined;
  const spec = theme.size.icon[size];
  return spec.kind === "text"
    ? symbolWeight(nativeFont(spec.style, "ios").weight)
    : undefined;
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
