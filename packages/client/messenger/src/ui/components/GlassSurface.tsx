import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { View, type ColorValue } from "react-native";
import type { Colors, Tokens } from "../theme/palette";
import { corners, cornerStyle, type CornerRadii } from "../theme/radius";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";

/**
 * What the surface is: a floating control or bar, a sheet (the more opaque
 * glass), or a prominent control tinted with the app's colour.
 */
type GlassTone = "control" | "sheet" | "tint";

export type GlassSurfaceProps = {
  tone?: GlassTone;
  /** One radius for every corner, or each corner's own. */
  radius?: number | CornerRadii;
  /** The glass reacts to touches (controls). */
  interactive?: boolean;
  layout?: Layout | undefined;
  children?: ReactNode;
};

/** The opaque colour that stands in for glass on Android, which has none. */
function fallbackFill(colors: r<Colors>, tone: GlassTone): ColorValue {
  if (tone === "tint") return colors.tint;
  return tone === "sheet" ? colors.surfaceSheet : colors.surfaceFloating;
}

/**
 * The tint a glass tone lays over the glass; none for plain glass. The
 * prominent tint (88%) is a token, because a system colour cannot be mixed
 * here.
 */
function tintOf(
  tokens: r<Tokens>,
  tone: GlassTone,
): { tintColor?: ColorValue } {
  if (tone === "tint") return { tintColor: tokens.primaryGlass };
  return {};
}

/**
 * A native Liquid Glass surface on iOS 26, which adapts to Reduce Transparency
 * and Increase Contrast itself. On Android it is an opaque tonal surface from
 * the theme. It has no shadow or border on either platform.
 *
 * It is for the controls the system has no component for (the composer's
 * field and its neighbours, a floating menu), never for content, and never
 * inside other glass. The content sits inside the `GlassView`, so it is the
 * glass's own children and takes its place in it. Buttons are not drawn here:
 * the system glass button (`@expo/ui`) reacts to touch itself.
 */
export function GlassSurface(props: r<GlassSurfaceProps>) {
  const theme = useTheme();
  const tone = props.tone ?? "control";
  const shape = {
    ...cornerStyle(corners(props.radius ?? theme.radius.card)),
    overflow: "hidden" as const,
  };
  if (theme.platform === "android")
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
    <GlassView
      glassEffectStyle="regular"
      isInteractive={props.interactive === true}
      {...tintOf(theme.tokens, tone)}
      style={[shape, props.layout]}
    >
      {props.children}
    </GlassView>
  );
}
