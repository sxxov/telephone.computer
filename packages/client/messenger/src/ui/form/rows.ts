import type { ReactElement } from "react";
import { buttonLook } from "../controls/Button";
import type { ButtonLook } from "../controls/look";
import type { IconName } from "../icons";
import type { RowAction } from "./actions";

/** The colour of a row's title: the ordinary label, the tint for an action, or red for a loss. */
type RowTone = "default" | "tint" | "destructive";

/**
 * The row's own button at its end, for a row that is not a button itself: a
 * device's Revoke, the cache's Clear. It is the kit's small `Button` (glass on
 * iOS, tonal on Android), with its words and its glyph on both platforms.
 */
export type RowButton = {
  /** What it says. */
  label: string;
  /** What a screen reader says when the label is not enough: "Revoke iPhone 17". */
  accessibilityLabel?: string;
  /** A glyph before the label ("+ Link", R3-04). */
  icon?: IconName;
  /** Drawn red: the button loses something. */
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

export type FormRowProps = {
  title: string;
  /** A second line under the title, in the quiet colour. */
  subtitle?: string;
  /** A React Native view before the text, such as an avatar or an icon tile; the form hosts it. */
  leading?: ReactElement;
  /** A short value at the end: "12". */
  value?: string;
  /** iOS disclosure chevron: the row opens a page. Android lists draw none. */
  chevron?: boolean;
  /**
   * A row that is picked or not, such as a chat to share. iOS draws a check
   * mark at the end of a picked row and nothing on one that is not; Android
   * draws Material's `Checkbox`, ticked or not.
   */
  selected?: boolean;
  tone?: RowTone;
  disabled?: boolean;
  /** A spinner at the end: the row's action is running. */
  busy?: boolean;
  /** Without it the row is plain information, or has `button`. */
  onPress?: () => void;
  /** A button at the end of a row that has no `onPress`: the row stays information, and this is its action. */
  button?: RowButton;
  /** iOS swipe actions from the trailing edge, the destructive one last; Android ignores them. */
  swipe?: readonly r<RowAction>[];
  /** Runs when the row scrolls into view (iOS), so the list can read the next page. */
  onAppear?: () => void;
  /** What a screen reader says; by default the title, the subtitle and the value. */
  accessibilityLabel?: string;
};

/** What a screen reader says for a row: the text it draws, unless the screen names it. */
export function rowLabel(props: r<FormRowProps>): string {
  return (
    props.accessibilityLabel ??
    [props.title, props.subtitle, props.value]
      .filter((part: string | undefined) => part !== undefined)
      .join(", ")
  );
}

/** The look of a row's own button: the kit's small secondary button, red when it loses something. */
export function endButtonLook(button: r<RowButton>): ButtonLook {
  return buttonLook({
    label: button.label,
    onPress: button.onPress,
    size: "small",
    ...(button.destructive === true ? { tone: "destructive" as const } : {}),
    ...(button.icon === undefined ? {} : { icon: button.icon }),
    ...(button.disabled === undefined ? {} : { disabled: button.disabled }),
    ...(button.accessibilityLabel === undefined
      ? {}
      : { accessibilityLabel: button.accessibilityLabel }),
  });
}
