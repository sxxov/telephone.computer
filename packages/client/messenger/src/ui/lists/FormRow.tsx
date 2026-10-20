import { NativeRow } from "../form/NativeRow";
import type { RowContent } from "./RowContent";

export type FormRowProps = RowContent & {
  /** Without it the row is information, or acts through its trailing button or switch. */
  onPress?: () => void;
  disabled?: boolean;
  /** Its action is running: a spinner at its end. */
  busy?: boolean;
  /** By default a screen reader reads the title, the subtitle and the value. */
  accessibilityLabel?: string;
};

/**
 * A row of a short native group or a settings page (ui-library.md §5.4,
 * §7.3), drawn by the platform from the shared row content: a SwiftUI row in
 * a `Form` section on iOS, a Material 3 `ListItem` in the kit's segmented
 * group on Android. Every slot is drawn natively where the platform has a
 * control (switch, radio, checkbox, chevron, spinner, button); an avatar, a
 * tile or a logo is hosted. Its choice mark is placed by the kit (§0 R-5).
 * It sits in a `FormSection`.
 */
export function FormRow(props: r<FormRowProps>) {
  return <NativeRow {...props} />;
}
