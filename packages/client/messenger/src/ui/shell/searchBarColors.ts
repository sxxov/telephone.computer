import type { ColorValue } from "react-native";
import type { Theme } from "../theme/theme";

/** The colours `Stack.SearchBar` takes for the Android top app bar's search view. */
export type SearchBarColors = {
  headerIconColor?: ColorValue;
  textColor?: ColorValue;
  hintTextColor?: ColorValue;
};

/**
 * @deprecated The kit's `SearchField` (`src/ui/fields`) owns the search look
 * on both platforms (§0 R-6): the system's own colours on iOS, the 48 dp field
 * on Android, never the app bar's search view. This stays for the Chats,
 * in-chat and Forward search bars until their screens move to it (UL-20,
 * UL-21, UL-22).
 *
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
