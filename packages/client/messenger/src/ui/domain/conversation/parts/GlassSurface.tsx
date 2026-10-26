import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { View } from "react-native";
import { corners, cornerStyle, type CornerRadii } from "../../../theme/radius";
import { useTheme } from "../../../theme/useTheme";
import type { Layout } from "../../../primitives/placement";

export type GlassSurfaceProps = {
  /** One radius for every corner, or each corner's own. */
  radius?: number | CornerRadii;
  layout?: Layout | undefined;
  children?: ReactNode;
};

/**
 * A native Liquid Glass surface on iOS 26, which adapts to Reduce Transparency
 * and Increase Contrast itself. On Android it is an opaque tonal surface from
 * the theme. It has no shadow or border on either platform.
 *
 * It is for the floating pieces the system has no component for (the
 * composer's notices and what it holds above the field), never for content
 * (list rows, cards in a list, the timeline), and never inside other glass.
 * The content sits
 * inside the `GlassView`, so it is the glass's own children and takes its place
 * in it. Buttons are not drawn here: the system glass button (`@expo/ui`)
 * reacts to touch itself.
 */
export function GlassSurface(props: r<GlassSurfaceProps>) {
  const theme = useTheme();
  const shape = {
    ...cornerStyle(corners(props.radius ?? theme.radius.card)),
    overflow: "hidden" as const,
  };
  if (theme.platform === "android")
    return (
      <View
        style={[
          shape,
          { backgroundColor: theme.color.surface.screen.inset },
          props.layout,
        ]}
      >
        {props.children}
      </View>
    );
  return (
    <GlassView glassEffectStyle="regular" style={[shape, props.layout]}>
      {props.children}
    </GlassView>
  );
}
