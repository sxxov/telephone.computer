import type { TextFieldColors } from "@expo/ui/jetpack-compose";
import type { ColorValue } from "react-native";
import type { Theme } from "../theme/theme";

/**
 * The colours of a Material 3 text field, from the theme's roles: no container
 * of its own (the form is the surface), the text in the primary role, the
 * label, placeholder and supporting line quiet, the outline a separator that
 * turns to the accent with focus, and the destructive role on the label, the
 * line, the outline and the caret while the field is in error. The prefix (a
 * dialling code) reads as text.
 */
export function textFieldColors(theme: r<Theme>): TextFieldColors {
  const { text, accent, status, line } = theme.color;
  const clear = "transparent";
  return {
    focusedContainerColor: clear,
    unfocusedContainerColor: clear,
    disabledContainerColor: clear,
    errorContainerColor: clear,
    focusedTextColor: text.primary,
    unfocusedTextColor: text.primary,
    disabledTextColor: text.disabled,
    errorTextColor: text.primary,
    focusedLabelColor: text.secondary,
    unfocusedLabelColor: text.secondary,
    disabledLabelColor: text.disabled,
    errorLabelColor: status.destructive,
    focusedPlaceholderColor: text.secondary,
    unfocusedPlaceholderColor: text.secondary,
    focusedSupportingTextColor: text.secondary,
    unfocusedSupportingTextColor: text.secondary,
    errorSupportingTextColor: status.destructive,
    focusedIndicatorColor: accent.fill,
    unfocusedIndicatorColor: line.separator,
    errorIndicatorColor: status.destructive,
    cursorColor: accent.fill,
    errorCursorColor: status.destructive,
    focusedPrefixColor: text.primary,
    unfocusedPrefixColor: text.primary,
    disabledPrefixColor: text.disabled,
    errorPrefixColor: text.primary,
    focusedTrailingIconColor: text.primary,
    unfocusedTrailingIconColor: text.primary,
    disabledTrailingIconColor: text.disabled,
    errorTrailingIconColor: text.primary,
  };
}

/** Where a search field sits (§0 R-6): under a large title, at the top of a sheet, or above a picker's list. */
export type SearchPlacement = "header" | "inSheet" | "inPicker";

/** The colours of the one search field look, by role. */
export type SearchColors = {
  /** The field's fill: the inset step of its surface (a sheet's own inside a sheet, §0 R-1). */
  container: ColorValue;
  text: ColorValue;
  placeholder: ColorValue;
  icon: ColorValue;
};

/**
 * The search field's colours: the quiet inset fill of the surface it sits on
 * (the modal ladder inside a sheet), the text in the primary role, the
 * placeholder in the secondary one, and the glyphs as the text. One set for
 * every placement, so the look is one per platform (§0 R-6).
 */
export function searchColors(
  theme: r<Theme>,
  placement: SearchPlacement,
): SearchColors {
  const { surface, text } = theme.color;
  return {
    container:
      placement === "inSheet" ? surface.modal.inset : surface.screen.inset,
    text: text.primary,
    placeholder: text.secondary,
    icon: text.primary,
  };
}
