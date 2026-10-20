import type { TextFieldColors } from "@expo/ui/jetpack-compose";
import type { Tokens } from "../theme/palette";

/**
 * The colours of a Material 3 text field inside a form's card: no container
 * of its own, the label and supporting line quiet, and the error colour on the
 * label, the line, the indicator and the cursor.
 *
 * @deprecated The kit's `TextField` draws its own colours from the roles
 * (`fields/colors.ts`); this stays for the invite and phone fields until their
 * screens move to `TextField`, `AddressField` and `PhoneNumberField` (UL-24, UL-25).
 */
export function fieldColors(tokens: r<Tokens>): TextFieldColors {
  const clear = "transparent";
  return {
    focusedContainerColor: clear,
    unfocusedContainerColor: clear,
    disabledContainerColor: clear,
    errorContainerColor: clear,
    focusedTextColor: tokens.foreground,
    unfocusedTextColor: tokens.foreground,
    disabledTextColor: tokens.disabledForeground,
    errorTextColor: tokens.foreground,
    focusedLabelColor: tokens.mutedForeground,
    unfocusedLabelColor: tokens.mutedForeground,
    errorLabelColor: tokens.destructive,
    focusedPlaceholderColor: tokens.mutedForeground,
    unfocusedPlaceholderColor: tokens.mutedForeground,
    focusedSupportingTextColor: tokens.mutedForeground,
    unfocusedSupportingTextColor: tokens.mutedForeground,
    errorSupportingTextColor: tokens.destructive,
    focusedIndicatorColor: tokens.primary,
    unfocusedIndicatorColor: tokens.border,
    errorIndicatorColor: tokens.destructive,
    cursorColor: tokens.primary,
    errorCursorColor: tokens.destructive,
  };
}
