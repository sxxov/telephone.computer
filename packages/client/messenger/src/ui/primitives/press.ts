import type { ColorValue, PressableStateCallbackType } from "react-native";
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
 * The press feedback of the platform, for a kit piece that sets the box of
 * its `Pressable` itself (a page dot, a suggestion row). `Touchable` (ui-library.md
 * §7.1) draws the same layers for every other control; screens use that. iOS:
 * a row shows the pressed state layer behind it, any other control dims.
 * Android: a ripple at Material's pressed state layer. Spread onto a
 * `Pressable` with its box. Kit only.
 */
export function pressFeedback(
  theme: r<Pick<Theme, "platform" | "color" | "state">>,
  box: r<PressBox>,
  options: r<PressOptions> = {},
) {
  const ios = theme.platform === "ios";
  const highlight = { backgroundColor: theme.color.state.pressed };
  return {
    style: ({ pressed }: r<PressableStateCallbackType>) => {
      if (!ios || !pressed) return [box];
      return options.row === true
        ? [box, highlight]
        : [box, { opacity: theme.state.pressedOpacity }];
    },
    android_ripple: ios
      ? undefined
      : {
          color: options.ripple ?? theme.color.state.pressed,
          ...(options.borderless === true ? { borderless: true } : {}),
        },
  };
}
