import {
  background,
  glassEffect,
  shapes,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";

/** The outline a kit control's fill takes on iOS: a capsule (buttons, pills) or a circle (icon buttons, the add pill). */
export type IosOutline = "capsule" | "circle";

/**
 * The fill of a control the kit draws on iOS (AD0-3): its colour as the
 * control's own content over its Liquid Glass (§0 R-3), so the glass gives
 * the press and the depth but never the grey rim that reads as a border on a
 * white surface. `glass: false` draws the fill alone: the chosen pill (R-7)
 * and every disabled control.
 */
export function iosFill(
  fill: r<ColorValue>,
  outline: IosOutline,
  glass: boolean,
): ModifierConfig[] {
  const shape = outline === "circle" ? shapes.circle() : shapes.capsule();
  return [
    background(fill, shape),
    ...(glass
      ? [
          glassEffect({
            glass: { variant: "regular", interactive: true, tint: fill },
            shape: outline,
          }),
        ]
      : []),
  ];
}

/**
 * The fill of a disabled control (AD0-10, AD0-104): its fills drawn lowest
 * first, with no glass, so the disabled fill sits over the surface's own
 * colour and the control is opaque. Each background goes behind the one
 * before it, so the list is drawn reversed.
 */
export function iosDisabledFill(
  fills: readonly ColorValue[],
  outline: IosOutline,
): ModifierConfig[] {
  const shape = outline === "circle" ? shapes.circle() : shapes.capsule();
  return [...fills]
    .reverse()
    .map((fill: r<ColorValue>) => background(fill, shape));
}
