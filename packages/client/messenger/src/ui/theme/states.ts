/**
 * The state layers every kit control shows (ui-library.md §7.1, DC-30): one
 * pressed look, one busy look and one disabled look, on both platforms. The
 * kit's `Touchable` draws them for what React Native draws; a native control
 * (a Compose button, a SwiftUI button) takes the same colour roles, so a
 * disabled control looks the same whoever draws it.
 */
export type StateRoles = {
  /**
   * How far a pressed control dims on iOS, as a system button's label does
   * when it is touched. A row shows the `pressed` highlight instead, and
   * Android ripples in the `pressed` colour.
   */
  pressedOpacity: number;
  /**
   * How far the picture of a row that is off dims (a linked app that is
   * unavailable, AD0-114): Material's disabled content opacity, 38%. Its
   * words take the disabled label colour instead.
   */
  disabledOpacity: number;
};

export const STATE_ROLES: StateRoles = {
  pressedOpacity: 0.6,
  disabledOpacity: 0.38,
};

/** The fixed-width face of each platform, for a code the person reads out and types elsewhere. */
export const MONO_FONT = { ios: "Menlo", android: "monospace" } as const;
