import { useContext, useMemo, useRef, useState } from "react";
import { Animated, PixelRatio, View, useWindowDimensions } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { HIDDEN } from "../primitives/a11y";
import { grow } from "../theme/glyph";
import type { Sizes } from "../theme/sizes";
import { MOTION_ROLES } from "../theme/motion";
import type { Radii } from "../theme/radius";
import type { TypeStyleName } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { ShimmerContext, type ShimmerRegion } from "./shimmerContext";
import { shimmerClock } from "./shimmerClock";

/**
 * Skeletons (OWN-6, T13): the placeholders of content that is still arriving,
 * drawn in the final layout's geometry so that when the content replaces them
 * (`Reveal`) nothing moves or resizes. A placeholder stands for ink, so it
 * takes ink's direction (`color.skeleton.ink`: the label colour at 10 % in
 * light, 14 % in dark, over whatever it is on), and every placeholder of a
 * region is lifted by the one band of its `Shimmer`.
 *
 * - `Skeleton.Line`: one line of text, at its style's line height (it follows
 *   the text size), the ink bar the height of the letters and round-ended.
 * - `Skeleton.Circle`: an avatar, at one of the avatar sizes.
 * - `Skeleton.Block`: a photo or a card, at the size it will be.
 * Each kit component that waits on data builds its own skeleton from these
 * with its own tokens, so the placeholder is the component's size by
 * construction.
 */

/** The widths of a line, as a share of its room, in the order lines of one block take them: seeded, never random. */
const LINE_WIDTHS = ["92%", "74%", "56%"] as const;

/** The height of capital letters, as a share of the type's size: the ink bar of a line is this tall. */
const CAP_HEIGHT = 0.71;

type Percent = `${number}%`;

/** What every placeholder is drawn from: its shape and its ink, swept by the region's band. */
type InkProps = {
  radius: number;
  /** Its own size and place inside its parent: the line's bar, a circle's diameter, a block's box. */
  style: r<Record<string, number | string>>;
};

/** The band over one placeholder: a gradient as wide as 40 % of the region, placed in the region's own coordinates. */
function Band(props: r<{ region: ShimmerRegion; offset: number }>) {
  const theme = useTheme();
  const { width } = props.region;
  const band = width * MOTION_ROLES.loading.shimmer.band;
  const position = useMemo(
    () =>
      shimmerClock().sweep.interpolate({
        inputRange: [0, 1],
        outputRange: [-band - props.offset, width - props.offset],
      }),
    [band, width, props.offset],
  );
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: 0,
        width: band,
        transform: [{ translateX: position }],
      }}
    >
      <Svg width={band} height="100%">
        <Defs>
          <LinearGradient id="band" x1="0" y1="0" x2="1" y2="0">
            <Stop
              offset="0"
              stopColor={theme.skeleton.bandColor}
              stopOpacity={0}
            />
            <Stop
              offset="0.5"
              stopColor={theme.skeleton.bandColor}
              stopOpacity={theme.skeleton.bandOpacity}
            />
            <Stop
              offset="1"
              stopColor={theme.skeleton.bandColor}
              stopOpacity={0}
            />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#band)" />
      </Svg>
    </Animated.View>
  );
}

/** One placeholder: the ink, clipped to its shape, with the region's band travelling over it (or breathing, under Reduce Motion). */
function Ink(props: r<InkProps>) {
  const theme = useTheme();
  const region = useContext(ShimmerContext);
  const shape = useRef<View>(null);
  const [offset, setOffset] = useState<number | null>(null);
  const measure = () => {
    const root = region?.root.current;
    const here = shape.current;
    if (root === null || root === undefined || here === null) return;
    // Where this placeholder starts inside the region, so the band, which is the region's, is drawn at the right place.
    here.measureLayout(
      root,
      (left: number) => setOffset(left),
      () => undefined,
    );
  };
  const sweeping =
    region !== null &&
    region.motion === "sweep" &&
    region.width > 0 &&
    offset !== null;
  const breathing = region !== null && region.motion === "breath";
  const base = {
    backgroundColor: theme.color.skeleton.ink,
    borderRadius: props.radius,
    overflow: "hidden",
    ...props.style,
  } as const;
  const ink = (
    <View ref={shape} onLayout={measure} {...HIDDEN} style={base}>
      {sweeping ? <Band region={region} offset={offset} /> : null}
    </View>
  );
  if (!breathing) return ink;
  return (
    <Animated.View
      {...HIDDEN}
      style={{
        opacity: shimmerClock().breath,
        ...base,
      }}
    />
  );
}

type SkeletonLineProps = {
  /** The type style of the text the line stands for: its line height is the line's, at every text size. */
  textStyle: TypeStyleName;
  /** The line's width: one of the seeded widths (`seed` 0, 1, 2 give 92, 74 and 56 %), or its own. */
  seed?: 0 | 1 | 2;
  width?: Percent | number;
};

/**
 * A line of text. Its box is one line of the style at the text size now on the
 * device (`grow`: Dynamic Type on iOS, Android's font curve, each up to the style's
 * own cap, and Android's whole pixel per line), so the line that replaces it is the
 * same height; the ink bar inside it is the height of the letters, centred, round at
 * both ends.
 */
function Line(props: r<SkeletonLineProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { fontSize, lineHeight, maxFontSizeMultiplier } =
    theme.textStyle[props.textStyle].rn;
  const drawn = grow(theme, lineHeight, maxFontSizeMultiplier, fontScale);
  const box =
    theme.platform === "android"
      ? Math.ceil(drawn * PixelRatio.get()) / PixelRatio.get()
      : drawn;
  const bar =
    CAP_HEIGHT * grow(theme, fontSize, maxFontSizeMultiplier, fontScale);
  return (
    <View
      style={{
        width: props.width ?? LINE_WIDTHS[props.seed ?? 0],
        height: box,
      }}
      {...HIDDEN}
    >
      <Ink
        radius={theme.radius.control}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: (box - bar) / 2,
          height: bar,
        }}
      />
    </View>
  );
}

type SkeletonCircleProps = {
  /** An avatar size by its role, or the diameter of a round placeholder with a size of its own (a tile). */
  size: keyof Sizes["avatar"] | number;
};

/** A round placeholder: an avatar, at the avatar's own size. */
function Circle(props: r<SkeletonCircleProps>) {
  const theme = useTheme();
  const size =
    typeof props.size === "number" ? props.size : theme.size.avatar[props.size];
  return <Ink radius={size / 2} style={{ width: size, height: size }} />;
}

type SkeletonBlockProps = {
  /** The block's size: a number, or a share of its room for the width. */
  width: number | Percent;
  height: number;
  /** The corner of what it stands for: a card, a thumbnail, a bubble. */
  corner?: keyof Pick<Radii, "card" | "thumbnail" | "bubble" | "inlineCard">;
};

/** A box: a photo, a card, a bubble's body. */
function Block(props: r<SkeletonBlockProps>) {
  const theme = useTheme();
  return (
    <Ink
      radius={theme.radius[props.corner ?? "card"]}
      style={{ width: props.width, height: props.height }}
    />
  );
}

/** The placeholders, and what a component's own `.Skeleton` is built from. */
export const Skeleton = { Line, Circle, Block } as const;
