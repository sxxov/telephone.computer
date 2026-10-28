import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  Image,
  StyleSheet,
  Text,
  View,
  type ColorValue,
} from "react-native";
import { initials } from "../../lib/names";
import { HIDDEN } from "../primitives/a11y";
import Svg, {
  Defs,
  G,
  Image as SvgImage,
  LinearGradient,
  Rect,
  Stop,
} from "react-native-svg";
import type { Cut } from "./cutout";
import {
  ART,
  CLIP,
  HOLES,
  Holes,
  ExpressiveShape,
} from "./shape/ExpressiveShape";
import type { ShapeName } from "./shape/shapeArt";
import { Shimmer } from "../feedback/Shimmer";
import { ShimmerContext } from "../feedback/shimmerContext";
import { shimmerClock } from "../feedback/shimmerClock";
import { Skeleton } from "../feedback/Skeleton";
import { marks } from "../theme/marks";
import { MOTION_ROLES } from "../theme/motion";
import { useTheme } from "../theme/useTheme";

/** The initials of a name, in the monogram's ink at a fixed size: the avatar does not grow with the text. */
function Initials(props: r<{ name: string; size: number; ink: ColorValue }>) {
  const theme = useTheme();
  return (
    <Text
      {...HIDDEN}
      allowFontScaling={false}
      style={{
        color: props.ink,
        fontSize: props.size,
        fontWeight: marks(theme).initialsWeight,
      }}
    >
      {initials(props.name)}
    </Text>
  );
}

/** Where a face's photo is: on its way, drawn, or one that could not be (the monogram then stands in its place). */
type PhotoState = "loading" | "loaded" | "failed";

/**
 * The photos this session has drawn: a face whose file is in it paints the photo at its first frame, with no plate
 * and no fade (T13: an avatar is replaced once, and a photo already decoded needs no replacing at all).
 */
const SHOWN = new Set<string>();

/**
 * A photo fades in over the plate once it has loaded (OWN-6, T13): the plate shows no initials while the photo is on
 * its way, so a face is replaced once, by its photo, never initials then photo. The fade is the kit's reveal, in
 * place. The fade value belongs to the photo's file: a new file starts clear again.
 */
function useFade(uri: string) {
  const fade = useRef(new Animated.Value(SHOWN.has(uri) ? 1 : 0));
  const start = () => {
    SHOWN.add(uri);
    // A cached photo reports its load in the commit that mounts it, and an animation started in that commit runs on views not on screen yet: it ended at once, the photo cut in. Started two frames on, it moves them.
    setTimeout(() => {
      Animated.timing(fade.current, {
        toValue: 1,
        duration: MOTION_ROLES.loading.reveal,
        useNativeDriver: true,
      }).start();
    }, MOTION_ROLES.loading.nativeStart);
  };
  return { opacity: fade.current, start };
}

/**
 * A photo over what is under it, once it has loaded; a photo that fails to
 * load leaves what is under it (the monogram) in its place and says so
 * (`onError`), so its owner can read the file again.
 */
function Photo(
  props: r<{
    uri: string;
    onState: (state: PhotoState) => void;
    onError: (() => void) | undefined;
  }>,
) {
  const fade = useFade(props.uri);
  return (
    <Animated.View
      {...HIDDEN}
      style={[StyleSheet.absoluteFill, { opacity: fade.opacity }]}
    >
      <Image
        key={props.uri}
        {...HIDDEN}
        source={{ uri: props.uri }}
        style={StyleSheet.absoluteFill}
        onLoad={() => {
          fade.start();
          props.onState("loaded");
        }}
        onError={() => {
          props.onState("failed");
          props.onError?.();
        }}
      />
    </Animated.View>
  );
}

/**
 * A photo clipped to a shape, with the circles of the corner marks cut out of
 * it (Android's cookie for a group chat, and any face with a badge): the image
 * is drawn through the shape's own path as a clip and a mask that is clear in
 * the cuts, so what lies outside it is transparent and the avatar shows whatever it sits on in every
 * state (a card, a pressed or selected row), with no edge or ring of its own.
 * React Native cannot clip a view to a path, and a cover in the page colour was
 * a square plate on a card and a hairline at the box's sides. The SVG image
 * reports no failure, so a hidden React Native image of the same file says
 * when it cannot be drawn.
 */
function ShapePhoto(
  props: r<{
    uri: string;
    shape: ShapeName;
    size: number;
    cuts: readonly Cut[];
    onState: (state: PhotoState) => void;
    onError: (() => void) | undefined;
  }>,
) {
  const fade = useFade(props.uri);
  return (
    <>
      <Animated.View
        {...HIDDEN}
        style={[StyleSheet.absoluteFill, { opacity: fade.opacity }]}
      >
        <Svg
          {...HIDDEN}
          width={props.size}
          height={props.size}
          viewBox={`0 0 ${ART} ${ART}`}
          style={StyleSheet.absoluteFill}
        >
          <Defs>
            <Holes shape={props.shape} size={props.size} cuts={props.cuts} />
          </Defs>
          <SvgImage
            href={{ uri: props.uri }}
            width={ART}
            height={ART}
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${CLIP})`}
            {...(props.cuts.length === 0 ? {} : { mask: `url(#${HOLES})` })}
          />
        </Svg>
      </Animated.View>
      <Image
        key={props.uri}
        {...HIDDEN}
        source={{ uri: props.uri }}
        style={{
          position: "absolute",
          width: StyleSheet.hairlineWidth,
          height: StyleSheet.hairlineWidth,
          opacity: 0,
        }}
        onLoad={() => {
          fade.start();
          props.onState("loaded");
        }}
        onError={() => {
          props.onState("failed");
          props.onError?.();
        }}
      />
    </>
  );
}

/** Where the photo of `uri` is, given what the image last reported: a file already drawn this session is drawn at once. */
function stateOf(
  uri: string | undefined,
  reported: r<{ uri: string; state: PhotoState }> | null,
): PhotoState | "none" {
  if (uri === undefined) return "none";
  if (reported?.uri === uri) return reported.state;
  return SHOWN.has(uri) ? "loaded" : "loading";
}

/**
 * The plate of a photo that is on its way, as a placeholder (C146): a disc of the skeleton's ink in the face's own box,
 * swept by the band of the screen's shimmer, so every avatar, row and bar waiting at once shows one band in sync. A
 * face outside a shimmer region takes a region of its own, which runs on the same clock (`shimmerClock`), so its band is
 * in step with the screen's.
 */
function PendingPlate(props: r<{ active: boolean; size: number }>) {
  const region = useContext(ShimmerContext);
  if (!props.active) return null;
  const disc = <Skeleton.Circle size={props.size} />;
  return (
    <View {...HIDDEN} pointerEvents="none" style={StyleSheet.absoluteFill}>
      {region === null ? <Shimmer>{disc}</Shimmer> : disc}
    </View>
  );
}

/**
 * The shimmer over a plate that is not a circle (Android's cookie, C146): the band of the screen's clock, clipped by the
 * shape's own path (React Native cannot clip a view to a path, so the band is drawn in the SVG that holds the clip), or,
 * under Reduce Motion, the breath. The clock's value is native-driven and cannot move an SVG prop, so the plate listens
 * to it and draws the band where it is; only a pending cookie does, one at a time on a screen.
 */
function ShapeBand(
  props: r<{ shape: ShapeName; size: number; cuts: readonly Cut[] }>,
) {
  const theme = useTheme();
  const region = useContext(ShimmerContext);
  const motion = region?.motion ?? "still";
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    const clock = shimmerClock();
    const value = motion === "breath" ? clock.breath : clock.sweep;
    const id = value.addListener((state: r<{ value: number }>) =>
      setPhase(state.value),
    );
    return () => value.removeListener(id);
  }, [motion]);
  if (motion === "still") return null;
  const { bandColor, bandOpacity } = theme.skeleton;
  const band = ART * MOTION_ROLES.loading.shimmer.band;
  return (
    <Svg
      {...HIDDEN}
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${ART} ${ART}`}
      style={StyleSheet.absoluteFill}
    >
      <Defs>
        <Holes shape={props.shape} size={props.size} cuts={props.cuts} />
        <LinearGradient id="cookieBand" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={bandColor} stopOpacity={0} />
          <Stop offset="0.5" stopColor={bandColor} stopOpacity={bandOpacity} />
          <Stop offset="1" stopColor={bandColor} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <G clipPath={`url(#${CLIP})`}>
        {motion === "sweep" ? (
          <Rect
            x={-band + phase * (ART + band)}
            y={0}
            width={band}
            height={ART}
            fill="url(#cookieBand)"
          />
        ) : (
          // Reduce Motion: the whole plate breathes with the same clock as every other placeholder.
          <Rect
            x={0}
            y={0}
            width={ART}
            height={ART}
            fill={bandColor}
            opacity={(1 - phase) * 2.5 * bandOpacity}
          />
        )}
      </G>
    </Svg>
  );
}

/** A shaped plate waiting for its photo: the band over it, in the screen's shimmer or one of its own on the same clock. */
function PendingShape(
  props: r<{
    active: boolean;
    shape: ShapeName;
    size: number;
    cuts: readonly Cut[];
  }>,
) {
  const region = useContext(ShimmerContext);
  if (!props.active) return null;
  const band = <ShapeBand {...props} />;
  return (
    <View {...HIDDEN} pointerEvents="none" style={StyleSheet.absoluteFill}>
      {region === null ? (
        <Shimmer>
          <View style={{ width: props.size, height: props.size }}>{band}</View>
        </Shimmer>
      ) : (
        band
      )}
    </View>
  );
}

/** The initials (or glyph) show for a face with no photo coming, and for one whose photo failed. */
function monogramShown(state: PhotoState | "none", pending: boolean): boolean {
  return (state === "none" && !pending) || state === "failed";
}

export type FaceProps = {
  name: string;
  size: number;
  initials: number;
  fill: ColorValue;
  ink: ColorValue;
  photo?: string | undefined;
  /** The photo could not be drawn. */
  onPhotoError?: (() => void) | undefined;
  /**
   * The face has a photo that is on its way (its file is being read, so `photo` is not set yet): the plate shows no
   * initials meanwhile, so the face is replaced once, by its photo (OWN-6, T13).
   */
  pending?: boolean | undefined;
  /** A shape of Material 3 Expressive; a circle when left out. */
  shape?: ShapeName | undefined;
  /** Circles cut out of the face, in points from its top left corner: where its corner marks sit. Nothing is painted in them. */
  cuts?: readonly Cut[] | undefined;
  /** What sits on the face in the initials' place: a glyph. */
  glyph?: ReactNode;
};

/**
 * The circle (or an expressive shape) with the initials or a glyph, and the
 * photo over it. A face with a corner mark has the mark's circle cut out of it
 * (`cuts`), the plate and the photo alike, so the mark reads as cut out of it on
 * whatever lies behind the avatar. That draws the face from its shape's path
 * (an SVG) instead of a rounded view, as a cookie always is.
 */
export function Face(props: r<FaceProps>) {
  const theme = useTheme();
  const cuts = props.cuts ?? [];
  // The photo's state belongs to its file: a new file is on its way again.
  const [reported, setReported] = useState<{
    uri: string;
    state: PhotoState;
  } | null>(null);
  const photoState = stateOf(props.photo, reported);
  const onState = (state: PhotoState) => {
    if (props.photo !== undefined) setReported({ uri: props.photo, state });
  };
  // No initials while a photo is on its way (the plate stands for it): initials only for a face with no photo or one that failed.
  const content = monogramShown(photoState, props.pending === true)
    ? (props.glyph ?? (
        <Initials name={props.name} size={props.initials} ink={props.ink} />
      ))
    : null;
  const shape = props.shape ?? "circle";
  // The plate of a photo that is on its way is the skeleton's ink, so a pending face and a skeleton row are one tone (T14).
  const waiting = props.pending === true || photoState === "loading";
  const fill = waiting ? theme.color.skeleton.ink : props.fill;
  if (shape !== "circle" || cuts.length > 0)
    return (
      <View {...HIDDEN} style={{ width: props.size, height: props.size }}>
        <ExpressiveShape
          shape={shape}
          size={props.size}
          fill={fill}
          cuts={cuts}
        >
          {content}
        </ExpressiveShape>
        <PendingShape
          active={waiting}
          shape={shape}
          size={props.size}
          cuts={cuts}
        />
        {props.photo === undefined || photoState === "failed" ? null : (
          <ShapePhoto
            key={props.photo}
            uri={props.photo}
            shape={shape}
            size={props.size}
            cuts={cuts}
            onState={onState}
            onError={props.onPhotoError}
          />
        )}
      </View>
    );
  return (
    <View
      {...HIDDEN}
      style={{
        width: props.size,
        height: props.size,
        borderRadius: theme.radius.control,
        // A waiting face's plate is the shimmering disc below; the plate of a settled one is its fill.
        backgroundColor: waiting ? undefined : fill,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <PendingPlate active={waiting} size={props.size} />
      {content}
      {props.photo === undefined || photoState === "failed" ? null : (
        <Photo
          key={props.photo}
          uri={props.photo}
          onState={onState}
          onError={props.onPhotoError}
        />
      )}
    </View>
  );
}
