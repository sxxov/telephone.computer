import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import type { Segment } from "../primitives/vocabulary";
import { cornerStyle, segmentRadii } from "../theme/radius";
import type { RowMetrics } from "../theme/rows";
import type { Theme } from "../theme/theme";
import { useRowFill } from "./segment";

/**
 * The iOS hairline under a row, inset to its text and, in a group, ending at
 * the group's inner padding as the native form's separators do (AD0-99), not
 * at the group's edge; Android sets rows apart by space.
 */
function Separator(props: r<{ theme: Theme; inset: number; end: number }>) {
  if (props.theme.platform !== "ios") return null;
  return (
    <View
      {...HIDDEN}
      style={{
        position: "absolute",
        right: props.end,
        bottom: 0,
        left: props.inset,
        height: StyleSheet.hairlineWidth,
        backgroundColor: props.theme.color.line.separator,
      }}
    />
  );
}

/**
 * The frame around a row. In a group (`segment`): a segment of the group,
 * inside the screen margins, on the raised surface, with the group's large
 * outside corners and its inner ones between segments; iOS joins the
 * segments with a hairline under the text, Android sets them 2 dp apart (one
 * look, ui.md 1.10 and 6.8). Full bleed (no `segment`): the row on the list's
 * surface, with the iOS hairline under it. Its fill comes from the surface
 * around it (`useRowFill`), so a group in a sheet stays lighter than the sheet.
 */
export function RowFrame(
  props: r<{
    theme: Theme;
    metrics: RowMetrics;
    segment: Segment | undefined;
    children: ReactNode;
  }>,
) {
  const { theme, metrics, segment } = props;
  const fill = useRowFill(theme, segment !== undefined);
  if (segment === undefined)
    return (
      <View style={{ backgroundColor: fill }}>
        {props.children}
        <Separator theme={theme} inset={metrics.separatorInset} end={0} />
      </View>
    );
  const last = segment.index === segment.count - 1;
  return (
    <View
      style={[
        {
          marginHorizontal: metrics.groupMargin,
          marginBottom: last ? 0 : metrics.segmentGap,
          backgroundColor: fill,
          overflow: "hidden",
        },
        cornerStyle(
          segmentRadii(
            segment,
            theme.radius.segmentOuter,
            theme.radius.segmentInner,
          ),
        ),
      ]}
    >
      {props.children}
      {last ? null : (
        <Separator
          theme={theme}
          inset={metrics.separatorInset}
          end={metrics.paddingH}
        />
      )}
    </View>
  );
}
