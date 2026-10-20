import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { useLayout, usePadding } from "./layout";
import type { Layout, Sides, SpaceRole } from "./vocabulary";

/**
 * A step of the surface ladder, relative to the container it sits in (§0
 * R-1): `base` is the page, `raised` a group or a card, lighter than its
 * container in light and dark, `inset` a quiet fill set apart from both.
 */
type SurfaceLevel = "base" | "raised" | "inset";

export type SurfaceProps = {
  level: SurfaceLevel;
  /** `card` rounds it with the card role; `none` keeps it square, as a page is. */
  shape?: "card" | "none";
  padding?: SpaceRole | Sides;
  layout?: Layout;
  children?: ReactNode;
};

/**
 * A surface of the ladder. UL-10 publishes its level through SurfaceContext,
 * so `raised` resolves one step above the container and a modal one lifts.
 */
export function Surface(props: r<SurfaceProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const padding = usePadding(props.padding);
  const shape = props.shape ?? (props.level === "base" ? "none" : "card");
  return (
    <View
      style={[
        { backgroundColor: theme.color.surface.screen[props.level] },
        shape === "card" && { borderRadius: theme.radius.card },
        padding,
        placement,
      ]}
    >
      {props.children}
    </View>
  );
}
