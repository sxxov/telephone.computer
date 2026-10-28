import { View, useWindowDimensions } from "react-native";
import { Skeleton } from "../feedback/Skeleton";
import { HIDDEN } from "../primitives/a11y";
import { SHAPE_OF } from "../theme/expressive";
import { rowMetrics, type RowDensity } from "../theme/rows";
import { useTheme } from "../theme/useTheme";
import { RowFrame } from "./rowFrame";
import { useSegment } from "./segment";
import type { Segment } from "../primitives/vocabulary";

type RowSkeletonProps = {
  /** The density of the row it stands for: a chat, a person, or a setting. */
  density: RowDensity;
  /** What leads the row: an avatar or a setting's icon tile (both round), or nothing. */
  leading?: "avatar" | "icon";
  /** The avatar is a group chat's: on Android its placeholder is Material 3's cookie, as the avatar is. */
  group?: boolean;
  /** A second line under the title: a chat's preview, a person's number. */
  subtitle?: boolean;
  /** The time at the end of the title's line, as a chat row has. */
  time?: boolean;
  /** A value at the row's end, as a setting has ("Linked", a count). */
  value?: boolean;
  /** Which of the seeded widths the title and the subtitle take, so rows of a list do not all end in the same place. */
  seed?: 0 | 1 | 2;
  segment?: Segment;
};

/** The seeded width after the one given: rows in a list take them in turn. */
function next(seed: 0 | 1 | 2): 0 | 1 | 2 {
  return seed === 2 ? 0 : ((seed + 1) as 1 | 2);
}

/**
 * The placeholder of a `Row` (OWN-6): the same frame, the same least height,
 * the same avatar size and padding and gap as the row at that density, with a
 * round placeholder for the avatar and a line for each line of words, so the
 * row that replaces it is the same size and nothing under it moves. The title
 * and subtitle are lines of the row's own styles (the row title, the
 * supporting text), and the time the caption's.
 */
export function RowSkeleton(props: r<RowSkeletonProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const segment = useSegment(props.segment);
  const seed = props.seed ?? 0;
  const metrics = rowMetrics(
    theme,
    props.density,
    {
      lines: props.subtitle === true ? 2 : 1,
      leading: props.leading,
    },
    width,
  );
  return (
    <RowFrame theme={theme} metrics={metrics} segment={segment}>
      <View
        {...HIDDEN}
        style={{
          minHeight: metrics.minHeight,
          flexDirection: "row",
          alignItems: "center",
          gap: metrics.gap,
          paddingHorizontal: metrics.paddingH,
          paddingVertical: metrics.paddingV,
        }}
      >
        {props.leading === undefined ? null : (
          <Skeleton.Circle
            size={
              props.leading === "icon" ? theme.size.tile.row : metrics.avatar
            }
            {...(props.group === true &&
            props.leading === "avatar" &&
            theme.platform === "android"
              ? { shape: SHAPE_OF.group }
              : {})}
          />
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: theme.layout.item,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Skeleton.Line textStyle="rowTitle" seed={seed} />
            </View>
            {props.time === true ? (
              <Skeleton.Line textStyle="caption" width="18%" />
            ) : null}
          </View>
          {props.subtitle === true ? (
            <Skeleton.Line textStyle="supporting" seed={next(seed)} />
          ) : null}
        </View>
        {props.value === true ? (
          <Skeleton.Line textStyle="supporting" width="18%" />
        ) : null}
      </View>
    </RowFrame>
  );
}
