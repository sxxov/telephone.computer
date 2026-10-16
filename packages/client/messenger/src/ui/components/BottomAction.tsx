import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/useTheme";
import { PrimaryButton } from "./PrimaryButton";
import { ScrollEdge } from "./ScrollEdge";
import { SecondaryButton } from "./SecondaryButton";

export type BottomActionProps = {
  primary: { label: string; onPress: () => void; disabled?: boolean };
  /** A glass capsule stacked above the primary button (a text button beside it on Android). */
  secondary?: { label: string; onPress: () => void };
};

/** The gap above the bottom safe area, and between stacked buttons. */
const GAP = 8;

/**
 * The screen's bottom action. On iOS the primary button is the glass itself,
 * floating 16 pt in from the sides, with the content fading under it. On
 * Android it sits in a flat 80 pt tonal bar. Scrolled content needs bottom
 * padding of `theme.size.actionFade` plus the bottom inset.
 */
export function BottomAction(props: r<BottomActionProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  if (theme.platform === "android")
    return (
      <View
        style={[
          styles.bar,
          {
            height: theme.size.actionBar + insets.bottom,
            paddingBottom: insets.bottom,
            backgroundColor: theme.colors.surfaceFloating,
            gap: GAP,
            paddingHorizontal: theme.space.lg,
          },
        ]}
      >
        {props.secondary !== undefined && (
          <SecondaryButton variant="text" {...props.secondary} />
        )}
        <PrimaryButton {...props.primary} layout={{ flex: 1 }} />
      </View>
    );
  return (
    <>
      <ScrollEdge
        edge="bottom"
        height={theme.size.actionFade + insets.bottom}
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
        {props.secondary !== undefined && (
          <SecondaryButton {...props.secondary} />
        )}
        <PrimaryButton {...props.primary} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  floating: { position: "absolute" },
});
