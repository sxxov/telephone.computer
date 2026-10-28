import { NativeRow } from "./native/NativeRow";
import type { ActionTone } from "../primitives/vocabulary";
import type {
  RowContent,
  RowTrailing,
  TrailingPending,
  TrailingProgress,
} from "./RowContent";

/** An action a row's swipe shows. */
export type RowSwipeAction = {
  label: string;
  onPress: () => void;
  /** `destructive` is drawn red and is the one a full swipe runs. */
  tone?: ActionTone;
};

export type FormRowProps = Omit<RowContent, "trailing"> & {
  /** What sits at the row's end; a bar for how far something has come, and a value still on its way, are a native row's only. */
  trailing?: RowTrailing | TrailingProgress | TrailingPending;
  /**
   * The subtitle has not arrived (C146): one line of ink at the subtitle's own size and line height, under its own
   * shimmer, in the subtitle's place, so the row is as tall as it will be. Ignored when `subtitle` is set.
   */
  subtitlePending?: boolean;
  /**
   * The title's lines at most: `1` for a title that is a name given to a
   * thing (a device's name, AD0-40), which keeps one line and ends in an
   * ellipsis, never wrapping mid-word. Without it the title wraps.
   */
  lines?: 1;
  /** Without it the row is information, or acts through its trailing button or switch. */
  onPress?: () => void;
  disabled?: boolean;
  /** Its action is running: a spinner at its end. */
  busy?: boolean;
  /** By default a screen reader reads the title, the subtitle and the value. */
  accessibilityLabel?: string;
  /**
   * iOS: actions a swipe from the trailing edge shows (Remove, Revoke), the
   * system's own list gesture. They repeat what the row's press or button
   * already offers, so Android, whose lists have no swipe, loses nothing.
   */
  swipe?: readonly RowSwipeAction[];
};

/**
 * A row of a short native group or a settings page (ui-library.md §5.4,
 * §7.3), drawn by the platform from the shared row content: a SwiftUI row in
 * a `Form` section on iOS, a Material 3 `ListItem` in the kit's segmented
 * group on Android. Every slot is drawn natively where the platform has a
 * control (switch, radio, checkbox, chevron, spinner, button); an avatar, a
 * tile or a logo is hosted. Its choice mark is placed by the kit (§0 R-5).
 * It sits in a `FormSection`. On iOS `swipe` adds the system's trailing
 * swipe actions.
 */
export function FormRow(props: r<FormRowProps>) {
  return <NativeRow {...props} />;
}
