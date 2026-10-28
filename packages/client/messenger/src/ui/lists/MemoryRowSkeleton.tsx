import { View, useWindowDimensions } from "react-native";
import { Skeleton } from "../feedback/Skeleton";
import { HIDDEN } from "../primitives/a11y";
import type { Segment } from "../primitives/vocabulary";
import { memoryRowMetrics, rowMetrics } from "../theme/rows";
import { useTheme } from "../theme/useTheme";
import { RowFrame } from "./rowFrame";
import { useSegment } from "./segment";

type MemoryRowSkeletonProps = {
  /** Which of the seeded widths the words' last line takes, so the rows of a group do not all end in one place. */
  seed?: 0 | 1 | 2;
  segment?: Segment;
};

/**
 * The placeholder of a `MemoryRow` (OWN-6, T13): the memory's own block at its
 * own sizes on the row's frame, the padding and the gap between its lines the row
 * draws with (`memoryRowMetrics`): two lines of its words in Body, the line of
 * the owner and the chat it comes from, and the Space line, so the row that
 * replaces it is the same height (about 142 dp against a message row's 70) and a
 * group of them reserves its final height. A memory whose words run to more
 * lines grows by them; the rest is the row's own.
 */
export function MemoryRowSkeleton(props: r<MemoryRowSkeletonProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const segment = useSegment(props.segment);
  const seed = props.seed ?? 0;
  const metrics = rowMetrics(
    theme,
    "setting",
    { lines: 2, leading: undefined },
    width,
  );
  const room = memoryRowMetrics(theme);
  return (
    <RowFrame theme={theme} metrics={metrics} segment={segment}>
      <View
        {...HIDDEN}
        style={{
          paddingHorizontal: metrics.paddingH,
          paddingVertical: room.paddingV,
          gap: room.gap,
        }}
      >
        <View>
          <Skeleton.Line textStyle="body" seed={0} />
          <Skeleton.Line textStyle="body" seed={seed === 0 ? 1 : seed} />
        </View>
        <Skeleton.Line textStyle="supporting" width="62%" />
        {/* The Space's name, and the sources' count at the line's end ("2 sources ›"). */}
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Skeleton.Line textStyle="supporting" width="38%" />
          <Skeleton.Line textStyle="supporting" width="22%" />
        </View>
      </View>
    </RowFrame>
  );
}
