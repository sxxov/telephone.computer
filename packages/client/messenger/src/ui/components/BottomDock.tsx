import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BOTTOM_ACTION } from "../theme/expressive";
import { useTheme } from "../theme/useTheme";

export type BottomDockProps = {
  /** What stacks at the bottom: a terms line, buttons. Each brings its own height. */
  children: ReactNode;
};

/**
 * The bottom of a first-run page: buttons, or a terms line over buttons,
 * stacked under the scrolling content, in the page's own colour. It is a row
 * of the page and not a layer over it, so the content ends where the buttons
 * begin and nothing is faded or measured around it: the same look as
 * `BottomAction` on Android, with no band or shading (ui.md 1.10). It grows with its
 * content and keeps clear of the home indicator and the navigation bar.
 *
 * @deprecated Replaced by the kit's `ActionArea` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function BottomDock(props: r<BottomDockProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  // Android: the bottom action rule of ui.md 1.10, 16 dp above the navigation bar.
  const edge =
    theme.platform === "android" ? BOTTOM_ACTION.margin : theme.space.sm;
  return (
    <View
      style={{
        paddingHorizontal: theme.space.lg,
        paddingTop: edge,
        paddingBottom: insets.bottom + edge,
        gap: theme.space.sm,
      }}
    >
      {props.children}
    </View>
  );
}
