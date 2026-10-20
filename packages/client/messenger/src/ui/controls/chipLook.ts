import type { ColorValue } from "react-native";
import type { IconName } from "../icons";
import type { ActionTone } from "../primitives/vocabulary";
import type { Theme } from "../theme/theme";

/** What a pill draws, resolved once by the facade for both platforms' renderers. */
export type ChipLook = {
  label: string;
  icon: IconName | undefined;
  /** A filter's state; left out for a pill that is not a filter (an action, an entry, a fact). */
  selected: boolean | undefined;
  tone: ActionTone;
  onPress: (() => void) | undefined;
  onRemove: (() => void) | undefined;
  accessibilityLabel: string;
};

/** A pill that takes a press: a filter, an action or a removable entry. A pill without one is a fact. */
export function pressable(look: r<ChipLook>): boolean {
  return look.onPress !== undefined || look.onRemove !== undefined;
}

/**
 * The colour of a pill's words and glyph: on the accent when it is the
 * chosen filter (§0 R-7), red when it loses something (R3-58), else the label.
 */
export function chipInk(theme: r<Theme>, look: r<ChipLook>): ColorValue {
  if (look.selected === true) return theme.color.text.onAccent;
  if (look.tone === "destructive") return theme.color.status.destructive;
  return theme.color.text.primary;
}

/** What a screen reader says to remove an entry: "Remove aisha@example.com". */
export function removeLabel(look: r<ChipLook>): string {
  return `Remove ${look.label}`;
}
