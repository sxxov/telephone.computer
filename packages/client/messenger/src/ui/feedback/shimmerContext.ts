import { createContext, type RefObject } from "react";
import type { View } from "react-native";

/**
 * How a region's skeletons move: `sweep` the band across them, `breath` (Reduce
 * Motion) every placeholder easing between two opacities, or `still` until the
 * system has said which.
 */
export type ShimmerMotion = "sweep" | "breath" | "still";

/**
 * What a skeleton needs of the shimmer it is drawn in (OWN-6): the region's own
 * view, to measure its place from, and its width, which the band crosses.
 */
export type ShimmerRegion = {
  root: RefObject<View | null>;
  width: number;
  motion: ShimmerMotion;
};

/** The region a skeleton is drawn in; outside any `Shimmer` a placeholder is still. */
export const ShimmerContext = createContext<ShimmerRegion | null>(null);
