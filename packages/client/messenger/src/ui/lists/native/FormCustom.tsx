import { RNHostView as ComposeRNHostView } from "@expo/ui/jetpack-compose";
import { HStack, RNHostView as SwiftRNHostView } from "@expo/ui/swift-ui";
import { alignmentGuide } from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { useWindowDimensions, View } from "react-native";
import { screenMargin } from "../../theme/layout";
import { useTheme } from "../../theme/useTheme";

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
 * margin of its own. iOS's host does the same inside a form (the view was laid
 * out about 560 pt wide on a 402 pt phone, so words ran off the right edge,
 * DR-09), so on iOS too the view sits in a root of its row's width: the window
 * less the form's margins (none for a `full` row), and less the row's insets
 * unless the row has none (`bare`: a block with no card, such as `FormPlain`).
 */
export function FormCustom(
  props: r<{
    children: ReactElement;
    bare?: boolean;
    /** iOS: the row spans the window (a section with no side margins). */
    full?: boolean;
    /** iOS: where the row's separator starts, from its content's leading edge: under its text, as a real row's does (a placeholder row). */
    separatorFrom?: number;
  }>,
) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  if (theme.platform === "ios") {
    const margin =
      props.full === true
        ? 0
        : screenMargin(theme.layout.screenMargins, width).list;
    const insets = props.bare === true ? 0 : 2 * margin;
    const host = (
      <SwiftRNHostView matchContents={{ vertical: true }}>
        <View style={{ width: width - 2 * margin - insets }}>
          {props.children}
        </View>
      </SwiftRNHostView>
    );
    if (props.separatorFrom === undefined) return host;
    return (
      <HStack
        modifiers={[
          alignmentGuide("listRowSeparatorLeading", props.separatorFrom),
        ]}
      >
        {host}
      </HStack>
    );
  }
  return (
    <ComposeRNHostView matchContents={{ vertical: true }}>
      <View style={{ width: width - 2 * theme.spacing[4] }}>
        {props.children}
      </View>
    </ComposeRNHostView>
  );
}
