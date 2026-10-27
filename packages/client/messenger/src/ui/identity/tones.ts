import type { ColorValue } from "react-native";
import type { IconTone } from "../primitives/tone";
import type { Theme } from "../theme/theme";

/** A tile's colour: the quiet grey, the accent for an action, or red for a loss. */
export type TileTone = "neutral" | "accent" | "destructive";

/** A tile's fill and the colour of the glyph on it. */
export type TileLook = { fill: ColorValue; glyph: IconTone };

/**
 * The look of a tone on a tile or a hero shape, the same on both platforms
 * (C135: neutral greys, red only for a loss). A row's tile: the quiet inset
 * grey with a secondary glyph, the accent the chosen grey with the label
 * colour. A hero sits on the page, so its quiet look is the chosen grey (it
 * shows on the page tone, AD0-35) with the glyph in the label colour, and its
 * accent is the accent fill itself, so the two roles never look alike
 * (AD0-34). A loss is the destructive wash with the glyph in red.
 */
export function tileLook(
  theme: r<Theme>,
  tone: TileTone,
  size: "row" | "hero" = "row",
): TileLook {
  const { surface, state, status, accent } = theme.color;
  const hero = size === "hero";
  switch (tone) {
    case "neutral":
      return hero
        ? { fill: state.selected, glyph: "default" }
        : { fill: surface.screen.inset, glyph: "secondary" };
    case "accent":
      return hero
        ? { fill: accent.fill, glyph: "onAccent" }
        : { fill: state.selected, glyph: "default" };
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
