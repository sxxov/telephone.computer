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
  /**
   * Children that do not fit go on to another line. `largeText`, for a
   * horizontal stack: one line until text is large (the layout's
   * `largeTextFrom`), then each child on a line of its own, at the stack's
   * width but for a child that sizes itself, which its own `layout.align`
   * places (search's scope, then Sort at the end).
   */
  wrap?: boolean | "largeText";
  padding?: SpaceRole | Sides;
  layout?: Layout;
  /**
   * The children are one element to a screen reader, which says this in
   * their place and never their changes as they happen: a number still
   * counting up with its unit ("1,000,000 credits").
   */
  accessibilityLabel?: string;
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
  const { width, fontScale } = useWindowDimensions();
  const placement = useLayout(props.layout);
  const padding = usePadding(props.padding);
  const horizontal = props.direction === "horizontal";
  // A line that breaks at large text: each child on its own line, as wide as the stack.
  const lines =
    horizontal &&
    props.wrap === "largeText" &&
    fontScale >= theme.layout.largeTextFrom;
  return (
    <View
      {...(props.accessibilityLabel === undefined
        ? {}
        : {
            accessible: true,
            accessibilityLabel: props.accessibilityLabel,
            accessibilityLiveRegion: "none" as const,
          })}
      style={[
        {
          flexDirection: horizontal && !lines ? "row" : "column",
          gap: spaceOf(theme, props.gap, width),
        },
        props.align !== undefined &&
          !lines && {
            alignItems: ALIGN[props.align],
          },
        props.justify !== undefined &&
          !lines && {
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
