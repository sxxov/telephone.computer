import { GlassEffectContainer, VStack } from "@expo/ui/swift-ui";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BOTTOM_ACTION } from "../theme/expressive";
import type { Theme, TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { NativeHost } from "./NativeHost";
import { PrimaryButton, PrimarySwiftButton } from "./PrimaryButton";
import { SecondaryButton, SecondarySwiftButton } from "./SecondaryButton";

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
  /**
   * Android: the page colour the action area is drawn in, so it is the same
   * colour as the page behind it (ui.md 1.10: no band). `background` by
   * default; a grouped page passes `backgroundList`. iOS draws no area.
   */
  page?: TokenName;
  /**
   * Android: a line above the buttons in the same area, such as a purchase's
   * renewal terms and legal links, which belong next to the button that buys
   * (ui.md 1.10: "a terms line sits above the buttons"). The screen adds its
   * height to the inset it leaves for the area. iOS ignores it.
   */
  terms?: ReactNode;
};

/** The gap above the bottom safe area, and between stacked buttons. */
const GAP = 8;

/**
 * The primary button with the secondary above it. A glass secondary and the
 * primary are neighbouring glass, so on iOS both are drawn in one SwiftUI host
 * inside one glass container; they are 8 pt apart and stay apart (the
 * container's spacing is smaller). A text secondary has no glass, and Android
 * has none, so those are the two controls in their parent's column.
 *
 * @deprecated Replaced by the kit's `ActionArea` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function ActionStack(props: r<BottomActionProps>) {
  const theme = useTheme();
  const { primary, secondary } = props;
  const ios = theme.platform === "ios";
  const variant =
    secondary === undefined
      ? null
      : (secondary.variant ?? (ios ? "glass" : "text"));
  if (secondary !== undefined && ios && variant === "glass")
    return (
      <NativeHost matchContents={{ vertical: true }}>
        <GlassEffectContainer spacing={GAP / 2}>
          <VStack spacing={GAP}>
            <SecondarySwiftButton {...secondary} variant="glass" />
            <PrimarySwiftButton {...primary} />
          </VStack>
        </GlassEffectContainer>
      </NativeHost>
    );
  return (
    <>
      {secondary !== undefined && (
        <SecondaryButton {...secondary} variant={variant ?? "text"} />
      )}
      <PrimaryButton {...primary} />
    </>
  );
}

/** What the secondary action adds above the primary one on iOS. */
function stackedHeight(
  theme: r<Theme>,
  variant: SecondaryVariant | null,
): number {
  if (variant === null) return 0;
  return (variant === "text" ? theme.size.hit : theme.size.button) + GAP;
}

/**
 * The height the bottom action takes: the room above the home indicator that
 * the floating buttons use on iOS, the flat bar on Android.
 */
function actionHeight(
  theme: r<Theme>,
  bottomInset: number,
  variant: SecondaryVariant | null,
): number {
  if (theme.platform === "android")
    return (
      theme.size.actionBar +
      bottomInset +
      (variant === null ? 0 : theme.size.hit + GAP)
    );
  return theme.size.actionInset + bottomInset + stackedHeight(theme, variant);
}

/**
 * The bottom padding scrolled content needs to clear a `BottomAction`: pass
 * the secondary's variant when it has one.
 *
 * @deprecated Replaced by the kit's `ActionAreaScope` and `useActionAreaInset` (UL-11); features move with their screen cards, and UL-30 removes it.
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
 * floating 16 pt in from the sides with nothing around it (ui.md 1.7), and the
 * content runs under it. On Android it follows the one rule of ui.md 1.10: the
 * page's own colour with no band, shading, shadow or divider; M3 Expressive's
 * medium filled button inside the 16 dp margins, 16 dp above the navigation
 * bar, with a secondary text button stacked above it. The area is opaque, so
 * content scrolled behind it does not show through. Scrolled content needs
 * the bottom padding `useActionInset` gives.
 *
 * @deprecated Replaced by the kit's `ActionArea` (UL-11); features move with their screen cards, and UL-30 removes it.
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
            minHeight: actionHeight(theme, insets.bottom, variant),
            paddingTop: BOTTOM_ACTION.margin,
            paddingBottom: insets.bottom + BOTTOM_ACTION.margin,
            backgroundColor: theme.tokens[props.page ?? "background"],
            gap: GAP,
            paddingHorizontal: BOTTOM_ACTION.margin,
          },
        ]}
      >
        {props.terms}
        {props.secondary !== undefined && (
          <SecondaryButton {...props.secondary} variant="text" />
        )}
        <PrimaryButton {...props.primary} />
      </View>
    );
  return (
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
      <ActionStack {...props} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: "flex-end",
  },
  floating: { position: "absolute" },
});
