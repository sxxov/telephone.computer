import { Host, Spacer } from "@expo/ui/swift-ui";
import {
  frame,
  glassEffect,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { StyleSheet, View } from "react-native";
import { HIDDEN } from "./a11y";
import { useTheme } from "../theme/useTheme";

/**
 * The Liquid Glass of an input drawn in React Native (C147, §0 R-3): a
 * SwiftUI plate behind the field, the system's regular glass in a rounded
 * rectangle of the given corner radius, filling the field's own box. It takes
 * no touch and says nothing to a screen reader: the field above it keeps its
 * focus, keyboard and caret, and the system draws the glass, with no fill,
 * rim or shadow of the app's own. iOS only; the caller draws nothing on
 * Android. The field's box has its own size from its own content, so the plate
 * follows it, whatever the text size.
 */
export function GlassPlate(props: r<{ radius: number }>) {
  const theme = useTheme();
  const modifiers: ModifierConfig[] = [
    frame({ maxWidth: Infinity, maxHeight: Infinity }),
    glassEffect({
      glass: { variant: "regular" },
      shape: "roundedRectangle",
      cornerRadius: props.radius,
    }),
  ];
  return (
    <View {...HIDDEN} pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Host colorScheme={theme.scheme} style={StyleSheet.absoluteFill}>
        <Spacer modifiers={modifiers} />
      </Host>
    </View>
  );
}
