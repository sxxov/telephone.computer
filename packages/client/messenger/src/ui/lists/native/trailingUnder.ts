import { useWindowDimensions } from "react-native";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import type { NativeRowProps } from "./contentRow";

/** The trailing kinds that go under the words at large text: the ones with a width of their own. */
const UNDER_KINDS = ["value", "pending", "progress", "button"] as const;

/** Whether a trailing kind goes under the words at large text (a count, a switch, a chevron and a spinner stay at the end). */
export function goesUnder(
  kind: NonNullable<NativeRowProps["trailing"]>["kind"] | undefined,
): boolean {
  return (UNDER_KINDS as readonly (string | undefined)[]).includes(kind);
}

/** Whether the text is large enough that a row's trailing value, bar or button goes under its words (`layout.largeTextFrom`). */
export function largeText(theme: r<Theme>, fontScale: number): boolean {
  return fontScale >= theme.layout.largeTextFrom;
}

/**
 * Whether a row's value, bar or button goes under its title, on both platforms (AD2-11, LT-2): from the layout's large-text
 * threshold, as the system's accessibility layout does, because beside a title it squeezes the title into a column, breaks
 * its own words ("Re-voke") or cuts the part of a name that says which one it is. A row with nothing of those keeps one line.
 */
export function useTrailingUnder(row: r<NativeRowProps>): boolean {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return largeText(theme, fontScale) && goesUnder(row.trailing?.kind);
}
