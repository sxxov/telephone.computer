import type { ColorValue } from "react-native";
import type { IconTone } from "../primitives/tone";
import type { Theme } from "../theme/theme";

/**
 * A tile's colour: the quiet grey for a row that informs or navigates (the
 * default), the accent only for a row that adds something (AD2-2, as
 * `RowLeading` says), or red for a loss.
 */
export type TileTone = "neutral" | "accent" | "destructive";

/** A tile's fill and the colour of the glyph on it. */
export type TileLook = { fill: ColorValue; glyph: IconTone };

/**
 * The neutral hero's fill. On Android in light it is the separator grey, the
 * darkest quiet grey the ladder has (1.4:1 on the page), because the chosen
 * grey (1.17:1 on the page) left the cookie barely there (AD0-35); on iOS and
 * in dark the chosen grey already reads (1.25:1 and 1.8:1).
 */
function heroFill(theme: r<Theme>): ColorValue {
  const { line, state } = theme.color;
  return theme.platform === "android" && theme.scheme === "light"
    ? line.separator
    : state.selected;
}

/**
 * The look of a tone on a tile or a hero shape, the same on both platforms
 * (C135: neutral greys, red only for a loss). A row's tile: the quiet inset
 * grey with a secondary glyph; the accent, the accent fill with its ink, the
 * one tile that is not grey, so it is the one that adds (AD2-2). A hero sits
 * on the page, so its quiet look is the chosen grey (it shows on the page
 * tone, AD0-35) with the glyph in the label colour, and its accent is the
 * accent fill itself, so the two roles never look alike (AD0-34); a row's
 * accent tile on iOS is the accent circle too, where the neutral row symbol
 * is bare. A loss is the destructive wash with the glyph in red.
 */
export function tileLook(
  theme: r<Theme>,
  tone: TileTone,
  size: "row" | "hero" = "row",
): TileLook {
  const { surface, status, accent } = theme.color;
  const hero = size === "hero";
  switch (tone) {
    case "neutral":
      return hero
        ? { fill: heroFill(theme), glyph: "default" }
        : { fill: surface.screen.inset, glyph: "secondary" };
    case "accent":
      // The accent circle on both platforms, as the hero is: on iOS so it is never the bare glyph the neutral row has (AD0-34), on Android so it is never the grey a neutral tile is (the chosen grey was 1.1:1 from it, AD2-2).
      return { fill: accent.fill, glyph: "onAccent" };
    case "destructive":
      return { fill: status.destructiveWash, glyph: "destructive" };
  }
}

/**
 * The glyph colour of a row's leading symbol on iOS, which has no tile (ui.md
 * 6.8): the label colour, the accent, or red.
 */
export const BARE_GLYPH: Record<TileTone, IconTone> = {
  neutral: "default",
  accent: "accent",
  destructive: "destructive",
};
