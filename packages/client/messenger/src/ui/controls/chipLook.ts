import type { ColorValue } from "react-native";
import type { IconName } from "../icons";
import type { ActionTone } from "../primitives/vocabulary";
import type { Theme } from "../theme/theme";

/** What a pill draws, resolved once by the facade for both platforms' renderers. */
export type ChipLook = {
  label: string;
  icon: IconName | undefined;
  /** A filter's state; left out for a pill that is not a filter (an entry). */
  selected: boolean | undefined;
  tone: ActionTone;
  onPress: (() => void) | undefined;
  onRemove: (() => void) | undefined;
  accessibilityLabel: string;
  /** A count after the label, quieter than it so it never reads as part of the name (AD0-38): "Work 3". */
  count?: string | undefined;
  /** The count has not arrived (C146): a bar of ink in its slot, two digits wide, in the pill's own type style, where the number will be. */
  countPending?: boolean | undefined;
};

/**
 * The colour of a pill's words and glyph: on the accent when it is the
 * chosen filter (§0 R-7), red when it loses something (R3-58), else the label.
 */
export function chipInk(theme: r<Theme>, look: r<ChipLook>): ColorValue {
  if (look.selected === true) return theme.color.text.onAccent;
  if (look.tone === "destructive") return theme.color.status.destructive;
  return theme.color.text.primary;
}

/** The colour of a pill's count: the secondary grey, or the accent's quieter ink on the chosen pill. */
export function countInk(theme: r<Theme>, look: r<ChipLook>): ColorValue {
  return look.selected === true
    ? theme.color.text.onAccentSecondary
    : theme.color.text.secondary;
}

/** What a screen reader says to remove an entry: "Remove aisha@example.com". */
export function removeLabel(look: r<ChipLook>): string {
  return `Remove ${look.label}`;
}
