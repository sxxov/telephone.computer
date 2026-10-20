import type { ColorValue } from "react-native";
import type { Theme, TokenName } from "../theme/theme";

/** A tile's colour: the quiet grey, the accent for an action, or red for a loss. */
export type TileTone = "neutral" | "accent" | "destructive";

/** A tile's fill and the colour of the glyph on it. */
export type TileLook = { fill: ColorValue; glyph: TokenName };

/**
 * The look of a tone on a tile or a hero shape, the same on both platforms
 * (C135: neutral greys, red only for a loss). The accent tile is the chosen
 * grey with the label colour, a step stronger than the quiet one.
 */
export function tileLook(theme: r<Theme>, tone: TileTone): TileLook {
  const { surface, state, status } = theme.color;
  switch (tone) {
    case "neutral":
      return { fill: surface.screen.inset, glyph: "mutedForeground" };
    case "accent":
      return { fill: state.selected, glyph: "foreground" };
    case "destructive":
      return { fill: status.destructiveWash, glyph: "destructive" };
  }
}

/**
 * The glyph colour of a row's leading symbol on iOS, which has no tile (ui.md
 * 6.8): the label colour, the accent, or red.
 */
export const BARE_GLYPH: Record<TileTone, TokenName> = {
  neutral: "foreground",
  accent: "primary",
  destructive: "destructive",
};
