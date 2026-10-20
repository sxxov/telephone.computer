import type { ColorValue, PressableStateCallbackType } from "react-native";
import { STATE_ROLES } from "../theme/states";
import type { Theme } from "../theme/theme";

/** The box of a pressable: what the primitives need and no more. */
export type PressBox = {
  width?: number;
  height?: number;
  minWidth?: number;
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

export type PressOptions = {
  /**
   * A row of a list or menu. iOS shows the `pressed` highlight token behind
   * it, as a table cell does; it does not dim the row. Anything else (a text
   * button, an icon button, a capsule) dims on iOS.
   */
  row?: boolean;
  /** The ripple's colour on Android, for a control on a primary fill; default is `pressed`. */
  ripple?: ColorValue;
  /** The ripple spreads past the control's box, for a small glyph. */
  borderless?: boolean;
};

/**
 * @deprecated The kit's `Touchable` owns press feedback (ui-library.md §7.1);
 * this stays for today's components until their cards move them onto it.
 *
 * The press feedback of the platform. iOS: a row shows the highlight token
 * behind it, any other control dims. Android: a ripple in the foreground
 * colour at Material's pressed state layer (the `pressed` token). Spread
 * onto a `Pressable` with its box.
 */
export function pressFeedback(
  theme: r<Pick<Theme, "platform" | "tokens">>,
  box: r<PressBox>,
  options: r<PressOptions> = {},
) {
  const ios = theme.platform === "ios";
  const highlight = { backgroundColor: theme.tokens.pressed };
  return {
    style: ({ pressed }: r<PressableStateCallbackType>) => {
      if (!ios || !pressed) return [box];
      return options.row === true
        ? [box, highlight]
        : [box, { opacity: STATE_ROLES.pressedOpacity }];
    },
    android_ripple: ios
      ? undefined
      : {
          color: options.ripple ?? theme.tokens.pressed,
          ...(options.borderless === true ? { borderless: true } : {}),
        },
  };
}
