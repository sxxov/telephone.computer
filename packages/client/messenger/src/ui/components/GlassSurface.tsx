import { GlassContainer, GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { View } from "react-native";
import { corners, cornerStyle, type CornerRadii } from "../theme/radius";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";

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
 * Glass that sits beside other glass goes in one `GlassGroup`. The content sits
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
          { backgroundColor: theme.tokens.floating },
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

export type GlassGroupProps = {
  /** The room between the pieces, stacked in a column. */
  gap: number;
  children: ReactNode;
};

/**
 * Neighbouring glass shares one container (ui.md 1.6): on iOS the system draws
 * the pieces in one glass group, so they sample what is behind them together,
 * and a piece that is added or taken away does not change how the others look.
 * Android has no glass, so it is a plain column. A group holds only glass
 * pieces and the room between them, and a screen draws none while it has none,
 * because the container takes touches in its gaps.
 */
export function GlassGroup(props: r<GlassGroupProps>) {
  const theme = useTheme();
  const style = { gap: props.gap };
  if (theme.platform === "android")
    return <View style={style}>{props.children}</View>;
  return <GlassContainer style={style}>{props.children}</GlassContainer>;
}
