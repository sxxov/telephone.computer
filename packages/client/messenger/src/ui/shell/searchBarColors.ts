import type { ColorValue } from "react-native";
import type { Theme } from "../theme/theme";

/** The colours `Stack.SearchBar` takes for the Android top app bar's search view. */
export type SearchBarColors = {
  headerIconColor?: ColorValue;
  textColor?: ColorValue;
  hintTextColor?: ColorValue;
};

/**
 * The native search bar's colours. Android: the top app bar's search icon in
 * the bar's icon colour, like the actions beside it (the view's own default
 * is a lighter grey), the typed text in the label colour and the hint in the
 * supporting grey. iOS: the system's own, so nothing is set.
 */
export function searchBarColors(theme: r<Theme>): SearchBarColors {
  if (theme.platform === "ios") return {};
  return {
    headerIconColor: theme.tokens.foreground,
    textColor: theme.tokens.foreground,
    hintTextColor: theme.tokens.mutedForeground,
  };
}
