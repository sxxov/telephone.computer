import type { TextFieldColors } from "@expo/ui/jetpack-compose";
import type { Tokens } from "../../../../ui/theme/palette";

/**
 * The colours of a Material 3 text field inside a form's card: no container
 * of its own (the card is the surface), the label and supporting line quiet,
 * and the error colour on the label, the line, the indicator and the cursor.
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
