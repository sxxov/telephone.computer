import { FONT_SCALE_MAX_COMPACT } from "../../limits";
import { spForDp } from "../theme/fontScale";
import { marks } from "../theme/marks";
import type { Theme } from "../theme/theme";

/**
 * An icon's size role (ui-library.md §5.5, §0 R-11): `inline` beside text,
 * `row` leading a row, `button` and `buttonSmall` in buttons, `chip` in a
 * pill, `hero` in a hero tile.
 */
export type IconRole = keyof Theme["size"]["icon"];

/**
 * A glyph inside an avatar of a size role (`theme/marks.ts`): a Space's
 * glyph, or the glyph of a corner mark (the (+) and the remove mark). Kit
 * only: the identity components draw them.
 */
type AvatarGlyph = {
  avatar: keyof Theme["size"]["avatar"];
  part: "glyph" | "corner";
};

/** An icon's size: a role, or a glyph inside an avatar. */
export type IconSize = IconRole | AvatarGlyph;

/** The glyph size and, on iOS, whether it grows with the text. */
function glyphOf(
  theme: r<Theme>,
  size: IconRole | r<AvatarGlyph>,
): { glyph: number; grows: boolean } {
  if (typeof size === "string") {
    const role = theme.size.icon[size];
    return { glyph: role.glyph, grows: role.scale !== undefined };
  }
  const avatar = marks(theme).avatar[size.avatar];
  // An avatar does not grow with the text, so neither does a glyph inside it.
  return {
    glyph: size.part === "corner" ? avatar.cornerGlyph : avatar.glyph,
    grows: false,
  };
}

/**
 * What an icon of a size is drawn at, at a font scale: the square it takes
 * and the size its symbol is asked for.
 *
 * iOS: an SF Symbol grows with the text style of its role, as far as the
 * compact text styles do (limits.ts), because the boxes around icons (an icon
 * button, a row's column) keep their size; it never draws smaller than its
 * role. A role with no style (`hero`, in a fixed tile) and a glyph inside an
 * avatar keep their size.
 *
 * Android: Material Symbols are 24 / 20 / 18 dp by role and keep their size
 * at every font size (ui.md 1.10). The symbol is a glyph of a font, which
 * React Native sizes in sp through the system's non-linear font scale, so it
 * is asked for the sp that comes out at the box (`spForDp`).
 */
export function iconMetrics(
  theme: r<Theme>,
  size: IconRole | r<AvatarGlyph>,
  fontScale: number,
): { box: number; requested: number } {
  const { glyph, grows } = glyphOf(theme, size);
  if (theme.platform === "android")
    return { box: glyph, requested: spForDp(glyph, fontScale) };
  if (!grows) return { box: glyph, requested: glyph };
  const scale = Math.min(Math.max(fontScale, 1), FONT_SCALE_MAX_COMPACT);
  const box = Math.round(glyph * scale);
  return { box, requested: box };
}
