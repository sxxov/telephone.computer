import {
  contentShape,
  frame,
  onTapGesture,
  shapes,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";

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
