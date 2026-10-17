import type { SwitchColors } from "@expo/ui/jetpack-compose";
import {
  contentShape,
  frame,
  onTapGesture,
  shapes,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import type { Tokens } from "../theme/palette";

/**
 * The SwiftUI modifiers that give a control a touch area of `hit` points when
 * it draws smaller: the frame it sits in, the whole frame hit-testable, and a
 * tap on that frame that presses it. A tap on the control itself is the
 * control's own (it comes first), so a press is never delivered twice. A
 * disabled control takes no tap on the margin either: `onTapGesture` is not
 * stopped by SwiftUI's `disabled`, so it is left out.
 */
export function iosHitArea(
  hit: number,
  onPress: () => void,
  enabled: boolean,
): ModifierConfig[] {
  return [
    frame({ minWidth: hit, minHeight: hit }),
    contentShape(shapes.rectangle()),
    ...(enabled ? [onTapGesture(onPress)] : []),
  ];
}

/**
 * An Android token as the plain string Compose text takes. Android tokens are
 * always CSS colour strings; the empty string is what a system colour of iOS
 * would give, which never reaches Compose.
 */
export function androidColor(value: r<ColorValue>): string {
  return typeof value === "string" ? value : "";
}

/**
 * The colours of a Compose switch in the monochrome scheme: the accent track
 * with the on-accent thumb when on, a muted track with a grey thumb and
 * outline when off. A Compose control given no colours draws the host's
 * seeded Material 3 palette, and that palette carries a hue even from a grey
 * seed (its primary is a chroma-36 tone), so a switch names its own.
 */
export function switchColors(tokens: r<Tokens>): SwitchColors {
  return {
    checkedThumbColor: androidColor(tokens.primaryForeground),
    checkedTrackColor: androidColor(tokens.primary),
    checkedBorderColor: androidColor(tokens.primary),
    uncheckedThumbColor: androidColor(tokens.mutedForeground),
    uncheckedTrackColor: androidColor(tokens.muted),
    uncheckedBorderColor: androidColor(tokens.mutedForeground),
    disabledCheckedThumbColor: androidColor(tokens.disabledForeground),
    disabledCheckedTrackColor: androidColor(tokens.disabled),
    disabledCheckedBorderColor: androidColor(tokens.disabled),
    disabledUncheckedThumbColor: androidColor(tokens.disabledForeground),
    disabledUncheckedTrackColor: androidColor(tokens.disabled),
    disabledUncheckedBorderColor: androidColor(tokens.disabledForeground),
  };
}
