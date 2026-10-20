import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { spaceOf, useLayout, usePadding } from "./layout";
import type { Layout, Sides, SpaceRole } from "./vocabulary";

export type StackProps = {
  /** `vertical` (the default) puts its children one under another. */
  direction?: "vertical" | "horizontal";
  gap?: SpaceRole;
  /** How the children line up across the stack. */
  align?: "start" | "center" | "end" | "stretch";
  /** How the children share the stack's length. */
  justify?: "start" | "center" | "end" | "between";
  /** Children that do not fit go on to another line. */
  wrap?: boolean;
  padding?: SpaceRole | Sides;
  layout?: Layout;
  children?: ReactNode;
};

const ALIGN = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
} as const;

const JUSTIFY = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  between: "space-between",
} as const;

/** Children in a line with a role gap: with Box, the only layout a screen writes. */
export function Stack(props: r<StackProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const placement = useLayout(props.layout);
  const padding = usePadding(props.padding);
  return (
    <View
      style={[
        {
          flexDirection: props.direction === "horizontal" ? "row" : "column",
          gap: spaceOf(theme, props.gap, width),
        },
        props.align !== undefined && { alignItems: ALIGN[props.align] },
        props.justify !== undefined && {
          justifyContent: JUSTIFY[props.justify],
        },
        props.wrap === true && { flexWrap: "wrap" },
        padding,
        placement,
      ]}
    >
      {props.children}
    </View>
  );
}
