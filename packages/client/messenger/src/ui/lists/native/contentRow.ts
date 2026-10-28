import type { ColorValue } from "react-native";
import { buttonLook } from "../../controls/Button";
import type { ButtonLook } from "../../controls/look";
import type { FormRowProps } from "../FormRow";
import type { TrailingButton } from "../RowContent";
import type { Theme } from "../../theme/theme";

/**
 * What the native renderers of `FormRow` take (ui-library.md §7.3): the
 * public props, and what only the kit sets. A paged section reads its next
 * page as its last row appears on iOS (`onAppear`).
 */
export type NativeRowProps = FormRowProps & {
  /** iOS: runs when the row scrolls into view; Android draws a "Show more" row instead. */
  onAppear?: () => void;
  /** A stand-in the kit lays out under a skeleton (`placeholderRow`): its words are blank, and it is never read or pressed. */
  placeholder?: boolean;
  /**
   * A placeholder's own trailing button reports its drawn size (points on iOS, dp on Android), so the skeleton's pill is the
   * button's real frame at any text size and not a sum of its parts (`placeholderRow`).
   */
  /**
   * The least height the row has (points on iOS, dp on Android): a row that takes the place of a placeholder is as tall as the
   * placeholder was (`slotHeight`), so the swap moves nothing under it. On iOS it is the row's content, inside the list's own
   * insets.
   */
  minHeight?: number;
  placeholderFrame?: (box: {
    readonly width: number;
    readonly height: number;
  }) => void;
};

/**
 * Whether a row's bar has nothing left to show: a finished bar fills its own
 * track, so it reads as a rule and says nothing the row's words do not (AD0-77).
 */
export function progressDone(value: number | null): boolean {
  return value !== null && value >= 1;
}

/** A title that ends in a push name: "+1 555-010-0006 ~Ben". */
const NAME_NOTE = /^(.*\S) (~\S.*)$/u;

/**
 * A row's title in its two roles (AD5-7): the number or the contact's name in
 * the title role, and the "~push name" after it in the secondary role. The
 * note is the row's `titleNote`, or the "~name" a title ends in, so every
 * native row sets a person's name the way a chat row does, from one place.
 */
export function titleParts(
  row: r<Pick<NativeRowProps, "title" | "titleNote">>,
): { words: string; note: string | null } {
  if (row.titleNote !== undefined)
    return { words: row.title, note: row.titleNote };
  const match = NAME_NOTE.exec(row.title);
  return match === null
    ? { words: row.title, note: null }
    : { words: match[1] ?? row.title, note: match[2] ?? null };
}

/** What a screen reader says for a row: its words, unless the screen names it. */
export function rowSpoken(props: r<NativeRowProps>): string {
  if (props.accessibilityLabel !== undefined) return props.accessibilityLabel;
  const trailing = props.trailing;
  const value =
    trailing?.kind === "value"
      ? trailing.value
      : trailing?.kind === "badge"
        ? String(trailing.count)
        : trailing?.kind === "progress" && trailing.value !== null
          ? `${String(Math.round(trailing.value * 100))} percent`
          : undefined;
  return [props.title, props.titleNote, props.subtitle, value]
    .filter((part: string | undefined) => part !== undefined)
    .join(", ");
}

/** The title's colour: the label, red for a loss, the disabled label for a row that is off. */
export function titleColor(
  theme: r<Theme>,
  props: r<NativeRowProps>,
): ColorValue {
  if (props.disabled === true) return theme.color.text.disabled;
  return props.tone === "destructive"
    ? theme.color.status.destructive
    : theme.color.text.primary;
}

/** A chosen mark is in the accent; an empty one in the secondary tone; a disabled one in the disabled label. */
export function markColor(
  theme: r<Theme>,
  selected: boolean,
  disabled: boolean,
): ColorValue {
  if (disabled) return theme.color.text.disabled;
  return selected ? theme.color.accent.fill : theme.color.text.secondary;
}

/** The look of a row's own button: the kit's small secondary button (UL-11), red when it loses something. */
export function rowButtonLook(button: r<TrailingButton>): ButtonLook {
  return buttonLook({
    label: button.label,
    onPress: button.onPress,
    size: "small",
    ...(button.tone === undefined ? {} : { tone: button.tone }),
    ...(button.icon === undefined ? {} : { icon: button.icon }),
    ...(button.disabled === undefined ? {} : { disabled: button.disabled }),
    ...(button.busy === undefined ? {} : { busy: button.busy }),
    ...(button.accessibilityLabel === undefined
      ? {}
      : { accessibilityLabel: button.accessibilityLabel }),
  });
}
