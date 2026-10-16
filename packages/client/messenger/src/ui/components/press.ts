import type { PressableStateCallbackType } from "react-native";
import type { Theme } from "../theme/theme";

/** How far a pressed iOS control dims. */
const PRESSED_OPACITY = 0.6;

/** The ripple Material draws on a pressed control, unless the control names one. */
const RIPPLE = "rgba(0,0,0,0.12)";

/** The box of a pressable: what the primitives need and no more. */
export type PressBox = {
  width?: number;
  height?: number;
  minHeight?: number;
  borderRadius?: number;
  paddingHorizontal?: number;
  paddingVertical?: number;
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  paddingBottom?: number;
  flexDirection?: "row" | "column";
  alignItems?: "center" | "flex-start" | "flex-end" | "stretch";
  justifyContent?: "center" | "flex-start" | "flex-end" | "space-between";
  gap?: number;
  flexGrow?: number;
};

/**
 * The press feedback of the platform: iOS dims the pressed control, Android
 * draws a ripple. Spread onto a `Pressable` with its box.
 */
export function pressFeedback(
  theme: r<Theme>,
  box: r<PressBox>,
  ripple: string = RIPPLE,
) {
  const ios = theme.platform === "ios";
  return {
    style: ({ pressed }: r<PressableStateCallbackType>) =>
      ios && pressed ? [box, { opacity: PRESSED_OPACITY }] : [box],
    android_ripple: ios ? undefined : { color: ripple },
  };
}
