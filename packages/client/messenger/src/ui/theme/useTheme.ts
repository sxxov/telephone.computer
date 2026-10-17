import { Platform, useColorScheme } from "react-native";
import { selectTheme, type Theme } from "./theme";

/**
 * The theme of this platform and of the system appearance: iOS system
 * colours, Android Material 3 tonal surfaces, each in light or dark. A change
 * of appearance renders the app again with the other theme. The system says
 * nothing before it has settled, and the app is then drawn light.
 */
export function useTheme(): Theme {
  const scheme = useColorScheme();
  return selectTheme(Platform.OS, scheme === "dark" ? "dark" : "light");
}
