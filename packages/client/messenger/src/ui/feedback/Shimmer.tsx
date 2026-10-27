import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";
import {
  ShimmerContext,
  type ShimmerMotion,
  type ShimmerRegion,
} from "./shimmerContext";
import { holdClock } from "./shimmerClock";

type ShimmerProps = {
  /** What a screen reader says of the region while it waits: "Loading messages". Left out, the placeholders are hidden. */
  label?: string;
  layout?: Layout;
  /** The skeletons: every `Skeleton` and component `.Skeleton` below it is swept by the same band. */
  children: ReactNode;
};

/**
 * One shimmer for a region of the screen (OWN-6, T13): a single band, about
 * 40 % of the region's width, travels leading to trailing across every
 * skeleton in it at once, in sync, then rests, and starts again. Under Reduce
 * Motion nothing travels and the placeholders breathe instead. It draws no
 * surface of its own: wrap the screen's skeletons (or the list that shows them)
 * once, and every skeleton below it takes its place in the same sweep.
 */
export function Shimmer(props: r<ShimmerProps>) {
  const reduced = useReducedMotion();
  const placement = useLayout(props.layout);
  const root = useRef<View>(null);
  const [width, setWidth] = useState(0);
  const motion: ShimmerMotion =
    reduced.current === null ? "still" : reduced.current ? "breath" : "sweep";
  useEffect(
    () => (motion === "still" ? undefined : holdClock(motion)),
    [motion],
  );
  const region: ShimmerRegion = { root, width, motion };
  const named = props.label !== undefined;
  return (
    <ShimmerContext value={region}>
      <View
        ref={root}
        onLayout={(event: r<{ nativeEvent: { layout: { width: number } } }>) =>
          setWidth(event.nativeEvent.layout.width)
        }
        accessible={named}
        accessibilityRole={named ? "progressbar" : undefined}
        accessibilityLabel={props.label}
        accessibilityState={named ? { busy: true } : undefined}
        style={placement}
      >
        {props.children}
      </View>
    </ShimmerContext>
  );
}
