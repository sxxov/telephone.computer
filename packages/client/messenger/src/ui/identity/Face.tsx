import { useState, type ReactNode } from "react";
import { Image, StyleSheet, Text, View, type ColorValue } from "react-native";
import { initials } from "../../lib/names";
import { HIDDEN } from "../primitives/a11y";
import Svg, { Defs, Image as SvgImage } from "react-native-svg";
import type { Cut } from "./cutout";
import {
  ART,
  CLIP,
  HOLES,
  Holes,
  ExpressiveShape,
} from "./shape/ExpressiveShape";
import type { ShapeName } from "./shape/shapeArt";
import { marks } from "../theme/marks";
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

/**
 * A photo over what is under it, once it has loaded; a photo that fails to
 * load leaves what is under it (the monogram) in its place and says so
 * (`onError`), so its owner can read the file again.
 */
function Photo(props: r<{ uri: string; onError: (() => void) | undefined }>) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === props.uri) return null;
  return (
    <Image
      key={props.uri}
      {...HIDDEN}
      source={{ uri: props.uri }}
      style={StyleSheet.absoluteFill}
      onError={() => {
        setFailed(props.uri);
        props.onError?.();
      }}
    />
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
    onError: (() => void) | undefined;
  }>,
) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === props.uri) return null;
  return (
    <>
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
        onError={() => {
          setFailed(props.uri);
          props.onError?.();
        }}
      />
    </>
  );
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
  const content = props.glyph ?? (
    <Initials name={props.name} size={props.initials} ink={props.ink} />
  );
  const shape = props.shape ?? "circle";
  if (shape !== "circle" || cuts.length > 0)
    return (
      <View {...HIDDEN} style={{ width: props.size, height: props.size }}>
        <ExpressiveShape
          shape={shape}
          size={props.size}
          fill={props.fill}
          cuts={cuts}
        >
          {content}
        </ExpressiveShape>
        {props.photo === undefined ? null : (
          <ShapePhoto
            uri={props.photo}
            shape={shape}
            size={props.size}
            cuts={cuts}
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
        backgroundColor: props.fill,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {content}
      {props.photo === undefined ? null : (
        <Photo uri={props.photo} onError={props.onPhotoError} />
      )}
    </View>
  );
}
