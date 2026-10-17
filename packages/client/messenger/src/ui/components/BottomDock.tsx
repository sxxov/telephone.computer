import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/useTheme";

export type BottomDockProps = {
  /** What stacks at the bottom: a terms line, buttons. Each brings its own height. */
  children: ReactNode;
};

/**
 * The bottom of a first-run page: buttons, or a terms line over buttons,
 * stacked under the scrolling content, in the page's own colour. It is a row
 * of the page and not a layer over it, so the content ends where the buttons
 * begin and nothing is faded or measured around it. It grows with its
 * content and keeps clear of the home indicator and the navigation bar.
 */
export function BottomDock(props: r<BottomDockProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingHorizontal: theme.space.lg,
        paddingTop: theme.space.sm,
        paddingBottom: insets.bottom + theme.space.sm,
        gap: theme.space.sm,
      }}
    >
      {props.children}
    </View>
  );
}
