import type { ColorValue } from "react-native";
import type { ColorRoles } from "./palette";

/**
 * The state layers every kit control shows (ui-library.md §7.1, DC-30): one
 * pressed look, one busy look and one disabled look, on both platforms. The
 * kit's `Touchable` draws them for what React Native draws; a native control
 * (a Compose button, a SwiftUI button) takes the same colours from
 * `disabledColors`, so a disabled control looks the same whoever draws it.
 */
export type StateRoles = {
  /**
   * How far a pressed control dims on iOS, as a system button's label does
   * when it is touched. A row shows the `pressed` highlight instead, and
   * Android ripples in the `pressed` colour.
   */
  pressedOpacity: number;
};

export const STATE_ROLES: StateRoles = { pressedOpacity: 0.6 };

/** The fixed-width face of each platform, for a code the person reads out and types elsewhere. */
export const MONO_FONT = { ios: "Menlo", android: "monospace" } as const;

/**
 * The one disabled look of a native control, as a Compose button's `colors`
 * take it: its content in the disabled label colour and, when it has a
 * container, the disabled fill. A control with no container (a text button)
 * keeps none when it is disabled: it never turns into a filled chip (UL-04).
 */
export function disabledColors(
  color: r<Pick<ColorRoles, "state" | "text">>,
  container: "filled" | "none",
): { disabledContainerColor: ColorValue; disabledContentColor: ColorValue } {
  return {
    disabledContainerColor:
      container === "filled" ? color.state.disabledFill : "transparent",
    disabledContentColor: color.text.disabled,
  };
}
