import { useContext, useId, useMemo, useRef, useState } from "react";
import {
  Animated,
  PixelRatio,
  View,
  useWindowDimensions,
  type ColorValue,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { ExpressiveShape } from "../identity/shape/ExpressiveShape";
import type { ShapeName } from "../identity/shape/shapeArt";
import { HIDDEN } from "../primitives/a11y";
import { grow } from "../theme/glyph";
import type { Sizes } from "../theme/sizes";
import type { Theme } from "../theme/theme";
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

/**
 * The height of a line of SwiftUI text, as a share of the font's size: the system font's own line (17 pt sets 20.3,
 * 15 pt sets 17.9), not the style's `lineHeight` that React Native text takes (22, 20). A placeholder for words a native
 * row draws is this tall on iOS, so the row that replaces it is the same height.
 */
const SWIFTUI_LINE = 1.193;

type Percent = `${number}%`;

/**
 * The height of a line's ink bar at the text size now on the device (the letters' height), for what hosts the bar in a box
 * of its own size (a native row's slot).
 */
export function lineBar(
  theme: r<Theme>,
  textStyle: TypeStyleName,
  fontScale: number,
): number {
  const { fontSize, maxFontSizeMultiplier } = theme.textStyle[textStyle].rn;
  return CAP_HEIGHT * grow(theme, fontSize, maxFontSizeMultiplier, fontScale);
}

/** What every placeholder is drawn from: its shape and its ink, swept by the region's band. */
type InkProps = {
  radius: number;
  /** The ink's own colour, for a placeholder that stands over a container of its own tone (a tile's disc). */
  fill?: ColorValue;
  /** Its own size and place inside its parent: the line's bar, a circle's diameter, a block's box. */
  style: r<Record<string, number | string>>;
};

/** The band's falloff across its width: share of its full opacity at each stop, zero at both ends (a raised-cosine ramp, so no edge shows in light or dark). */
const BAND_STOPS = [
  { at: 0, share: 0 },
  { at: 0.15, share: 0.15 },
  { at: 0.3, share: 0.5 },
  { at: 0.5, share: 1 },
  { at: 0.7, share: 0.5 },
  { at: 0.85, share: 0.15 },
  { at: 1, share: 0 },
] as const;

/** The band over one placeholder: a gradient as wide as 40 % of the region, placed in the region's own coordinates. */
function Band(props: r<{ region: ShimmerRegion; offset: number }>) {
  const theme = useTheme();
  // One gradient id per band: bands in one tree must never share a definition.
  const gradient = `band${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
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
          <LinearGradient id={gradient} x1="0" y1="0" x2="1" y2="0">
            {/* Zero at both ends and eased between, in both looks: a band that ends on a step draws a seam down the column. */}
            {BAND_STOPS.map((stop: r<{ at: number; share: number }>) => (
              <Stop
                key={stop.at}
                offset={String(stop.at)}
                stopColor={theme.skeleton.bandColor}
                stopOpacity={stop.share * theme.skeleton.bandOpacity}
              />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${gradient})`} />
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
    backgroundColor: props.fill ?? theme.color.skeleton.ink,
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
  /** The words are a native (SwiftUI or Compose) view's: on iOS its line is the system font's, not the style's line height. */
  native?: true;
  /** The ink's own colour, for a line that stands over a fill of its own (a primary button's label on the accent). */
  fill?: ColorValue;
  /**
   * The ink bar alone, with no line box: for a native view that lays out its own unseen words beside it, which then
   * set the line's height at the text size now on the device, exactly as the words that replace the bar will.
   */
  bare?: true;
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
  const drawn =
    props.native === true && theme.platform === "ios"
      ? SWIFTUI_LINE * grow(theme, fontSize, maxFontSizeMultiplier, fontScale)
      : grow(theme, lineHeight, maxFontSizeMultiplier, fontScale);
  const box =
    theme.platform === "android"
      ? Math.ceil(drawn * PixelRatio.get()) / PixelRatio.get()
      : drawn;
  const bar = lineBar(theme, props.textStyle, fontScale);
  if (props.bare === true)
    return (
      <View
        style={{
          width: props.width ?? LINE_WIDTHS[props.seed ?? 0],
          height: bar,
        }}
        {...HIDDEN}
      >
        <Ink
          radius={theme.radius.control}
          {...(props.fill === undefined ? {} : { fill: props.fill })}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            height: bar,
          }}
        />
      </View>
    );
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
        {...(props.fill === undefined ? {} : { fill: props.fill })}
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
  /** The disc's colour when it stands over a container of its own tone: a tile's, which the row under the skeleton draws (the ink steps darker at the swap otherwise). */
  fill?: ColorValue;
  /**
   * The shape of what it stands for when it is not a circle: Android's group chat is Material 3's 4-sided cookie
   * (T13: the placeholder has the avatar's own shape). Drawn in the ink alone: the band does not cross a path.
   */
  shape?: ShapeName;
};

/** A round placeholder: an avatar, at the avatar's own size (and shape). */
function Circle(props: r<SkeletonCircleProps>) {
  const theme = useTheme();
  const size =
    typeof props.size === "number" ? props.size : theme.size.avatar[props.size];
  if (props.shape !== undefined && props.shape !== "circle")
    return (
      <View {...HIDDEN} style={{ width: size, height: size }}>
        <ExpressiveShape
          shape={props.shape}
          size={size}
          fill={props.fill ?? theme.color.skeleton.ink}
        />
      </View>
    );
  return (
    <Ink
      radius={size / 2}
      {...(props.fill === undefined ? {} : { fill: props.fill })}
      style={{ width: size, height: size }}
    />
  );
}

type SkeletonBlockProps = {
  /** The block's size: a number, or a share of its room for the width. */
  width: number | Percent;
  /** A number, or a share of its room (a block that fills a box whose height is not known here). */
  height: number | Percent;
  /** A corner radius of its own, in points, for a small shape that is neither (a symbol's rounded square). */
  radius?: number;
  /** The corner of what it stands for: a card, a thumbnail, a bubble. */
  corner?: keyof Pick<
    Radii,
    "card" | "thumbnail" | "bubble" | "inlineCard" | "control"
  >;
};

/** A box: a photo, a card, a bubble's body. */
function Block(props: r<SkeletonBlockProps>) {
  const theme = useTheme();
  return (
    <Ink
      radius={props.radius ?? theme.radius[props.corner ?? "card"]}
      style={{ width: props.width, height: props.height }}
    />
  );
}

/** The placeholders, and what a component's own `.Skeleton` is built from. */
export const Skeleton = { Line, Circle, Block } as const;
