import { useTheme } from "../theme/useTheme";
import { TextFieldAndroid } from "./TextFieldAndroid";
import { TextFieldIos } from "./TextFieldIos";
import type { TextFieldProps } from "./types";

export type { TextFieldProps } from "./types";

/**
 * One controlled text field, a row of a native form: on iOS the system's
 * labelled row with SwiftUI's `TextField` (the label, then the field, a prefix
 * and an action sharing the row, a footnote line under it); on Android
 * Material 3's outlined field with its label, prefix, trailing action and
 * supporting line, coloured from the roles. Its kind sets the keyboard, the
 * capitals and the autofill on both. A value the field did not report (a reset,
 * a restored draft) is written to it; the field's own echo never is.
 */
export function TextField(props: r<TextFieldProps>) {
  return useTheme().platform === "ios" ? (
    <TextFieldIos {...props} />
  ) : (
    <TextFieldAndroid {...props} />
  );
}
