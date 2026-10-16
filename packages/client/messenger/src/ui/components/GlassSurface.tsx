import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { withAlpha } from "../theme/color";
import type { Colors } from "../theme/palette";
import { corners, cornerStyle, type CornerRadii } from "../theme/radius";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import type { Layout } from "./layout";

/** The tint of a prominent glass control (the primary button). */
const TINT_GLASS_ALPHA = 0.88;
/** The faint tint of a small control that is not the screen's main action (the Link pill). */
const SOFT_TINT_GLASS_ALPHA = 0.14;

/**
 * What the surface is: a floating control or bar, a sheet (the more opaque
 * glass), a prominent control tinted with the app's colour, a small control
 * with a faint tint, or a backdrop that blurs and dims the screen behind it
 * (the long-press menu; the scrim alone where there is no glass).
 */
type GlassTone = "control" | "sheet" | "tint" | "softTint" | "backdrop";

export type GlassSurfaceProps = {
  tone?: GlassTone;
  /** One radius for every corner, or each corner's own. */
  radius?: number | CornerRadii;
  /** The glass reacts to touches (controls). */
  interactive?: boolean;
  layout?: Layout | undefined;
  children?: ReactNode;
};

/** The opaque colour that stands in for glass: Android and Reduce Transparency. */
function fallbackFill(colors: r<Colors>, tone: GlassTone): string {
  if (tone === "tint") return colors.tint;
  if (tone === "softTint") return colors.tintContainer;
  if (tone === "backdrop") return colors.scrim;
  return tone === "sheet" ? colors.surfaceSheet : colors.surfaceFloating;
}

/** The tint a glass tone lays over the glass; none for plain glass. */
function tintOf(colors: r<Colors>, tone: GlassTone): { tintColor?: string } {
  if (tone === "backdrop") return { tintColor: colors.scrim };
  if (tone === "tint" || tone === "softTint")
    return {
      tintColor: withAlpha(
        colors.tint,
        tone === "tint" ? TINT_GLASS_ALPHA : SOFT_TINT_GLASS_ALPHA,
      ),
    };
  return {};
}

/**
 * A native Liquid Glass surface on iOS 26. With Reduce Transparency, and on
 * Android, it is an opaque tonal surface from the theme. It has no shadow or
 * border on either platform. The glass sits behind the children as its own
 * layer so it never takes touches or screen-reader focus.
 */
export function GlassSurface(props: r<GlassSurfaceProps>) {
  const theme = useTheme();
  const tone = props.tone ?? "control";
  const shape = {
    ...cornerStyle(corners(props.radius ?? theme.radius.card)),
    overflow: "hidden" as const,
  };
  if (!theme.glass)
    return (
      <View
        style={[
          shape,
          { backgroundColor: fallbackFill(theme.colors, tone) },
          props.layout,
        ]}
      >
        {props.children}
      </View>
    );
  return (
    <View style={[shape, props.layout]}>
      <GlassView
        {...HIDDEN}
        pointerEvents="none"
        glassEffectStyle="regular"
        isInteractive={props.interactive === true}
        {...tintOf(theme.colors, tone)}
        style={[StyleSheet.absoluteFill, shape]}
      />
      {props.children}
    </View>
  );
}
