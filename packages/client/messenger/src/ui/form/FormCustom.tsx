import { RNHostView as ComposeRNHostView } from "@expo/ui/jetpack-compose";
import { RNHostView as SwiftRNHostView } from "@expo/ui/swift-ui";
import type { ReactElement } from "react";
import { useWindowDimensions, View } from "react-native";
import { useTheme } from "../theme/useTheme";

/**
 * A React Native view in a native form: the icon picker, whose colours and
 * glyphs no system control offers, and the words and picture at the top of a
 * first-run page. The form hosts it at its own width and the height it needs.
 *
 * Compose's host takes its height from the view but lays the view out at the
 * view's own width, however wide the form is (the hosted tree gets no width
 * constraint, so text does not wrap and a centred picture drifts off screen),
 * and it does not count a margin on the view's own root in that height, which
 * clips the last rows. So on Android the view sits in a root of the form's own
 * width (the screen less the list's side padding in `FormScreen`), with no
 * margin of its own. iOS's host gives the view the form's width itself.
 */
export function FormCustom(props: r<{ children: ReactElement }>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  if (theme.platform === "ios")
    return (
      <SwiftRNHostView matchContents={{ vertical: true }}>
        {props.children}
      </SwiftRNHostView>
    );
  return (
    <ComposeRNHostView matchContents={{ vertical: true }}>
      <View style={{ width: width - 2 * theme.space.lg }}>
        {props.children}
      </View>
    </ComposeRNHostView>
  );
}
