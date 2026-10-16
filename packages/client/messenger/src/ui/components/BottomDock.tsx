import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/useTheme";
import { ScrollEdge } from "./ScrollEdge";

export type BottomDockProps = {
  /** What stacks at the bottom: a terms line, buttons. Bring its own heights. */
  children: ReactNode;
  /** How tall the stack is beyond one button, so the fade behind it covers it. */
  extraHeight?: number;
};

/** The gap above the bottom safe area, and between stacked items. */
const GAP = 8;

/**
 * The bottom of a screen whose action is not one primary button with an
 * optional secondary one (see BottomAction): sign-in buttons under a terms
 * line. On iOS the stack floats 16 pt in from the sides over a bottom fade; on
 * Android it sits in a flat tonal bar that grows with its content. Scrolled
 * content needs bottom padding for the stack.
 */
export function BottomDock(props: r<BottomDockProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  if (theme.platform === "android")
    return (
      <View
        style={[
          styles.bar,
          {
            minHeight: theme.size.actionBar + insets.bottom,
            paddingBottom: insets.bottom,
            paddingTop: theme.space.md,
            paddingHorizontal: theme.space.lg,
            backgroundColor: theme.colors.surfaceFloating,
            gap: GAP,
          },
        ]}
      >
        {props.children}
      </View>
    );
  return (
    <>
      <ScrollEdge
        edge="bottom"
        height={
          theme.size.actionFade + insets.bottom + (props.extraHeight ?? 0)
        }
      />
      <View
        style={[
          styles.floating,
          {
            bottom: insets.bottom + GAP,
            left: theme.space.lg,
            right: theme.space.lg,
            gap: GAP,
          },
        ]}
      >
        {props.children}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  bar: { position: "absolute", left: 0, right: 0, bottom: 0 },
  floating: { position: "absolute" },
});
