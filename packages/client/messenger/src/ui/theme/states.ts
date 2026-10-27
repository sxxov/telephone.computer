import { SELECTED_BAND } from "./reference";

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
  /**
   * The band behind a selected message in Android's selection mode (C137):
   * a quiet fill across the row. In light it is the inset grey, under the
   * white bubble and capsule; in dark it is a faint lift from the black page,
   * below the bubble's raised step and the capsule's, because a raised thing
   * is lighter than what it sits on in dark too (AD4-18). Dark's inset grey
   * sat above both and made the capsule disappear (1.1:1).
   */
  selectedBand: { light: string; dark: string };
};

export const STATE_ROLES: StateRoles = {
  pressedOpacity: 0.6,
  disabledOpacity: 0.38,
  selectedBand: SELECTED_BAND,
};

/** The fixed-width face of each platform, for a code the person reads out and types elsewhere. */
export const MONO_FONT = { ios: "Menlo", android: "monospace" } as const;
