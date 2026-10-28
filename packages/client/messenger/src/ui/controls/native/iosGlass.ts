import { glassEffect, type ModifierConfig } from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";

/** The outline a kit control's glass takes on iOS: a capsule (buttons, pills), a circle (icon buttons), or a card's rounded rectangle (tiles). */
export type IosOutline = "capsule" | "circle" | { roundedRectangle: number };

/** What a glass control is made of: its outline, whether it answers the touch, and the tint of a primary one. */
export type IosGlassOptions = {
  outline: IosOutline;
  /** The glass answers the touch (its press bounce and shimmer); a control that cannot be pressed leaves it off. */
  interactive: boolean;
  /** The accent (or the destructive red) of a primary control: the system's prominent tinted glass. */
  tint?: ColorValue | undefined;
};

/**
 * The material of every control the kit draws on iOS (C147, §0 R-3): the
 * system's regular Liquid Glass in the control's outline, drawn by the system
 * with no fill, rim or shadow of the app's own. A primary control takes the
 * accent as a tint (the prominent tinted glass), every other control is plain
 * glass; what can be pressed is interactive, so the glass answers the touch.
 * Controls that sit side by side share one `GlassEffectContainer`, so the
 * glass of neighbours merges and morphs together, and none is ever inside
 * another glass piece.
 */
export function iosGlass(options: r<IosGlassOptions>): ModifierConfig[] {
  const { outline } = options;
  return [
    glassEffect({
      glass: {
        variant: "regular",
        ...(options.interactive ? { interactive: true } : {}),
        ...(options.tint === undefined ? {} : { tint: options.tint }),
      },
      shape: typeof outline === "string" ? outline : "roundedRectangle",
      ...(typeof outline === "string"
        ? {}
        : { cornerRadius: outline.roundedRectangle }),
    }),
  ];
}
