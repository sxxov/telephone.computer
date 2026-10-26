import type { ColorValue } from "react-native";
import type { Theme } from "../theme/theme";

/** The caret props of a React Native `TextInput`, per platform. */
export type CaretProps =
  | { selectionColor: ColorValue }
  | { cursorColor: ColorValue; selectionHandleColor: ColorValue };

/**
 * A text field's caret and selection handles in the accent (C135), not the
 * system's own hue: iOS tints the caret and handles with `selectionColor`;
 * Android takes the caret and the handles apart from the highlight, which
 * keeps the system's translucent colour so selected text stays readable.
 */
export function caretProps(theme: r<Theme>): CaretProps {
  const accent = theme.color.accent.fill;
  return theme.platform === "ios"
    ? { selectionColor: accent }
    : { cursorColor: accent, selectionHandleColor: accent };
}
