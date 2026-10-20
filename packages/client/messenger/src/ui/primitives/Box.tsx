import type { ReactNode } from "react";
import { View } from "react-native";
import { useLayout, usePadding } from "./layout";
import type { Layout, Sides, SpaceRole } from "./vocabulary";

export type BoxProps = {
  padding?: SpaceRole | Sides;
  layout?: Layout;
  children?: ReactNode;
};

/** A plain container with role padding: with Stack, the only layout a screen writes. */
export function Box(props: r<BoxProps>) {
  const placement = useLayout(props.layout);
  const padding = usePadding(props.padding);
  return <View style={[padding, placement]}>{props.children}</View>;
}
