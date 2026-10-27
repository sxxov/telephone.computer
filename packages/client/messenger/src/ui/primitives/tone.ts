import { createContext, useContext } from "react";
import type { ColorValue } from "react-native";
import type { Theme } from "../theme/theme";

/**
 * The colour roles text and glyphs take: `secondary` for supporting text,
 * `tertiary` for decoration only (a chevron), `destructive` for a loss,
 * `onAccent` on the accent fill, `onDestructive` on a filled destructive
 * control (white on iOS, AD4-7), `onMine` on the person's own message bubble
 * (C144), `onMedia` on a photo's dark scrim (the time pill), white in both
 * appearances.
 */
export type Tone =
  | "default"
  | "secondary"
  | "tertiary"
  | "destructive"
  | "onAccent"
  | "onDestructive"
  | "onMine"
  | "onMedia";

/**
 * A glyph's tones: a text tone, the `accent` (a chosen or actionable
 * symbol, C135) or `warning` (the amber of a status that waits).
 */
export type IconTone = Tone | "accent" | "warning";

/** What a control around its content says about it: one disabled look for all of them (DC-30). */
type ControlState = { disabled: boolean };

const ENABLED: ControlState = { disabled: false };

/** Kit only: a `Touchable` gives its content its state, so the text, glyphs and fills inside it draw the one disabled look. */
export const ControlStateContext = createContext<ControlState>(ENABLED);

/** Whether the control this content is drawn in is disabled. */
export function useControlState(): ControlState {
  return useContext(ControlStateContext);
}

/**
 * The colour of a tone. Content of a disabled control takes the disabled
 * label colour, whatever its tone, so every disabled control looks the same.
 */
export function toneColor(
  theme: r<Theme>,
  tone: IconTone | undefined,
  disabled: boolean,
): ColorValue {
  const { text, status, accent } = theme.color;
  if (disabled) return text.disabled;
  switch (tone ?? "default") {
    case "default":
      return text.primary;
    case "secondary":
      return text.secondary;
    case "tertiary":
      return text.tertiary;
    case "destructive":
      return status.destructive;
    case "onAccent":
      return text.onAccent;
    case "onDestructive":
      return text.onDestructive;
    case "onMine":
      return text.onMine;
    case "onMedia":
      return text.onMedia;
    case "accent":
      return accent.fill;
    case "warning":
      return status.offline;
  }
}
