import { View, useWindowDimensions } from "react-native";
import { ChipBar, type ChipBarProps } from "../../controls/ChipBar";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { spaceOf } from "../../primitives/layout";
import { useTheme } from "../../theme/useTheme";
import { Arriving, Cover, useCoverReveal } from "../reveal/coverReveal";

/**
 * The widths of the placeholder pills, in dp, in order: "All" with its count, then two Spaces' names with theirs. The
 * names are the app's own, so these are a typical pill (a name of about twelve letters and a two-digit count); the
 * pills that arrive are as wide as their words, and the bar fades from one to the other in place.
 */
const PILL_WIDTHS = [64, 132, 132] as const;

/**
 * The pills' placeholder (OWN-6, T13): pills of the bar's own height at the bar's own margin and gap, then the
 * round add button, so what replaces them is as tall as they are and nothing under the bar moves.
 */
function PillsSkeleton() {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const margin = spaceOf(theme, "screenMargin", width) ?? 0;
  const height = theme.size.control.chip;
  return (
    <Shimmer label="Loading Spaces">
      <View
        style={{
          minHeight: theme.platform === "android" ? theme.size.hit : height,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[2],
          paddingHorizontal: margin,
        }}
      >
        {PILL_WIDTHS.map((pill: number, index: number) => (
          <Skeleton.Block key={index} width={pill} height={height} />
        ))}
        <Skeleton.Circle size={height} />
      </View>
    </Shimmer>
  );
}

/**
 * The filter pills under the search. While their counts and Spaces are still being read (`pending`) a row of
 * placeholder pills covers the bar, and the real pills, laid out underneath from the start, fade in as it fades out
 * (one replacement; the bar keeps its height throughout, and an invisible bar takes no touch).
 */
export function Filters(props: r<{ bar: ChipBarProps; pending: boolean }>) {
  const reveal = useCoverReveal(props.pending);
  return (
    <View>
      <View pointerEvents={reveal.covering ? "none" : "auto"}>
        <Arriving progress={reveal.progress}>
          <ChipBar {...props.bar} />
        </Arriving>
      </View>
      {reveal.covering ? (
        // Over the bar from its top edge, in the bar's own box (a later sibling draws over the bar).
        <Cover progress={reveal.progress}>
          <PillsSkeleton />
        </Cover>
      ) : null}
    </View>
  );
}
