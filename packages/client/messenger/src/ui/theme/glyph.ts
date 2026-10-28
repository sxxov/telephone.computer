import { FONT_SCALE_MAX_COMPACT } from "../../limits";
import { dpForSp, spForDp } from "./fontScale";
import type { IconRole } from "./sizes";
import type { Theme } from "./theme";

/**
 * What a glyph is drawn at (ui-library.md §5.5, §0 R-11, C142): the square it
 * takes, `box`, in points or dp, and `requested`, the size its symbol is asked
 * for (an SF Symbol in points; a Material Symbol as text, in sp, which React
 * Native scales along the system's curve).
 */
export type GlyphMetrics = { box: number; requested: number };

/**
 * A glyph's size, as the helpers that draw a symbol to an image take it. Only
 * this file makes one (`glyphSizeOf`), so no size reaches a native helper from
 * outside the theme.
 */
declare const SIZE: unique symbol;
export type GlyphSize = number & { readonly [SIZE]: true };

/** The glyph a size gives, as the helpers take it. */
function glyphSize(box: number): GlyphSize {
  return box as GlyphSize;
}

/** Material Symbols are text: asked for in the sp that the system draws at the box's dp. */
function metricsOf(
  theme: r<Pick<Theme, "platform">>,
  box: number,
  fontScale: number,
): GlyphMetrics {
  return theme.platform === "android"
    ? { box, requested: spForDp(box, fontScale) }
    : { box, requested: box };
}

/**
 * The size of a glyph that holds its size at every text size: a glyph inside
 * an avatar (the avatar does not grow) and an illustration's glyph (it scales
 * with its picture, not the text).
 */
export function fixedGlyph(
  theme: r<Pick<Theme, "platform">>,
  glyph: number,
  fontScale: number,
): GlyphMetrics {
  return metricsOf(theme, glyph, fontScale);
}

/**
 * A size of text as it is drawn at a font scale, up to the style's cap: on iOS
 * the size times the scale; on Android the dp its sp comes out at on the
 * system's curve, which React Native's text then limits to size times cap.
 */
export function grow(
  theme: r<Pick<Theme, "platform">>,
  size: number,
  cap: number,
  fontScale: number,
): number {
  return theme.platform === "android"
    ? Math.min(dpForSp(size, fontScale), size * cap)
    : size * Math.min(fontScale, cap);
}

/**
 * What a glyph of a size role is drawn at, at a font scale.
 *
 * Beside words (`text`), the glyph is 1em of the type style of the words, at
 * the size the words are drawn at: on iOS the style's size at the font scale,
 * up to the style's own cap; on Android the dp the style's sp comes out at on
 * the system's non-linear font curve (large sizes grow less than small), up to
 * the same cap, as React Native's text does. Alone (`alone`), it is the role's
 * glyph grown the same way, never smaller than its role and held to the
 * compact cap, because the tile around it keeps its size (an icon button's
 * circle grows with its glyph, `useIconButtonSide`).
 */
export function glyphMetrics(
  theme: r<Pick<Theme, "platform" | "size" | "textStyle">>,
  role: IconRole,
  fontScale: number,
): GlyphMetrics {
  const spec = theme.size.icon[role];
  if (spec.kind === "text") {
    const { fontSize, maxFontSizeMultiplier } = theme.textStyle[spec.style].rn;
    const grown = grow(theme, fontSize, maxFontSizeMultiplier, fontScale);
    return metricsOf(theme, grown * (spec.scale ?? 1), fontScale);
  }
  const grown = grow(theme, spec.glyph, FONT_SCALE_MAX_COMPACT, fontScale);
  return metricsOf(theme, Math.max(grown, spec.glyph), fontScale);
}

/** A role's size as the helpers that draw a symbol to an image take it. */
export function glyphSizeOf(
  theme: r<Pick<Theme, "platform" | "size" | "textStyle">>,
  role: IconRole,
  fontScale: number,
): GlyphSize {
  return glyphSize(glyphMetrics(theme, role, fontScale).box);
}
