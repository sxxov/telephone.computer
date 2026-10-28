import { View } from "react-native";
import type { Action } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { InlineSnackbarAndroid } from "./native/InlineSnackbarAndroid";
import { InlineSnackbarIos } from "./native/InlineSnackbarIos";

/**
 * A notice about something that holds, in the kit's one notice form (T17, C145):
 * Material 3's snackbar on the inverse surface on Android, a glass capsule that
 * hugs its words on iOS, the action its one trailing label, no glyph. It stands
 * in the page's flow, so it never covers what is beside it; unlike
 * `snackbar.notify` it has no timer: it is up as long as it is drawn. It rests
 * 16 above what follows it (the dock's own 8 and one step more).
 */
export function InlineSnackbar(props: r<{ text: string; action?: r<Action> }>) {
  const theme = useTheme();
  return (
    <View style={{ paddingBottom: theme.spacing[2] }}>
      {theme.platform === "android" ? (
        <InlineSnackbarAndroid {...props} />
      ) : (
        <InlineSnackbarIos {...props} />
      )}
    </View>
  );
}
