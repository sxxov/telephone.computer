import {
  background,
  shapes,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";

/** The outline a kit control's fill takes on iOS: a capsule (buttons, pills) or a circle (icon buttons, the add pill). */
export type IosOutline = "capsule" | "circle";

/**
 * The fill of a control the kit draws on iOS (AD0-3, AD1-1): its colour as a
 * flat shape behind the control's content, with no Liquid Glass under it. The
 * glass drew a grey rim and a soft shadow under every fill on a white surface,
 * the border and shadow the owner rejected twice (§0 R-9), and grew and greyed
 * a pressed pill (AD1-33). The press is the plain button's own dimming.
 */
export function iosFill(
  fill: r<ColorValue>,
  outline: IosOutline,
): ModifierConfig[] {
  const shape = outline === "circle" ? shapes.circle() : shapes.capsule();
  return [background(fill, shape)];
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
