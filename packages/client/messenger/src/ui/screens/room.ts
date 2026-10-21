import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActionAreaInset } from "../controls/actionInset";
import { useTheme } from "../theme/useTheme";

/**
 * The room a template's scrolled content leaves under its end: it clears the
 * action area, or on Android (drawn edge to edge) the navigation bar. iOS's
 * automatic inset already clears the home indicator, which the area's height
 * also counts, so it is taken off once.
 */
export function useEndRoom(): number {
  const { platform } = useTheme();
  const area = useActionAreaInset();
  const { bottom } = useSafeAreaInsets();
  if (platform === "ios") return Math.max(0, area - bottom);
  return Math.max(area, bottom);
}
