import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HIT_TARGET } from "../theme/scale";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { PrimaryButton } from "./PrimaryButton";
import { ScrollEdge } from "./ScrollEdge";
import { SecondaryButton } from "./SecondaryButton";

/** How the secondary action looks above the primary one on iOS. */
type SecondaryVariant = "glass" | "text";

export type BottomActionProps = {
  primary: { label: string; onPress: () => void; disabled?: boolean };
  /**
   * A glass capsule stacked above the primary button (a text button beside it
   * on Android). With `variant: "text"` it is a plain text button on both
   * platforms: a quiet action such as "Restore purchase".
   */
  secondary?: {
    label: string;
    onPress: () => void;
    variant?: SecondaryVariant;
  };
};

/** The gap above the bottom safe area, and between stacked buttons. */
const GAP = 8;

/** What the secondary action adds above the primary one on iOS. */
function stackedHeight(
  theme: r<Theme>,
  variant: SecondaryVariant | null,
): number {
  if (variant === null) return 0;
  return (variant === "text" ? HIT_TARGET : theme.size.button) + GAP;
}

/**
 * The height the bottom action takes: the fade behind the floating buttons on
 * iOS, the flat bar on Android, each with the home indicator's inset.
 */
function actionHeight(
  theme: r<Theme>,
  bottomInset: number,
  variant: SecondaryVariant | null,
): number {
  return theme.platform === "android"
    ? theme.size.actionBar + bottomInset
    : theme.size.actionFade + bottomInset + stackedHeight(theme, variant);
}

/**
 * The bottom padding scrolled content needs to clear a `BottomAction`: pass
 * the secondary's variant when it has one.
 */
export function useActionInset(
  secondary: SecondaryVariant | null = null,
): number {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return actionHeight(theme, insets.bottom, secondary);
}

/**
 * The screen's bottom action. On iOS the primary button is the glass itself,
 * floating 16 pt in from the sides, with the content fading under it. On
 * Android it sits in a flat 80 pt tonal bar. Scrolled content needs the bottom
 * padding `useActionInset` gives.
 */
export function BottomAction(props: r<BottomActionProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const variant =
    props.secondary === undefined ? null : (props.secondary.variant ?? "glass");
  if (theme.platform === "android")
    return (
      <View
        style={[
          styles.bar,
          {
            height: actionHeight(theme, insets.bottom, variant),
            paddingBottom: insets.bottom,
            backgroundColor: theme.colors.surfaceFloating,
            gap: GAP,
            paddingHorizontal: theme.space.lg,
          },
        ]}
      >
        {props.secondary !== undefined && (
          <SecondaryButton {...props.secondary} variant="text" />
        )}
        <PrimaryButton {...props.primary} layout={{ flex: 1 }} />
      </View>
    );
  return (
    <>
      <ScrollEdge
        edge="bottom"
        height={actionHeight(theme, insets.bottom, variant)}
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
          <SecondaryButton {...props.secondary} variant={variant ?? "glass"} />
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
