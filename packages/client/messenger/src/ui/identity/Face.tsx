import { useState, type ReactNode } from "react";
import { Image, StyleSheet, Text, View, type ColorValue } from "react-native";
import { initials } from "../../lib/names";
import { HIDDEN } from "../components/a11y";
import { ExpressiveShape, ShapeCutout } from "../components/ExpressiveShape";
import type { ShapeName } from "../components/shapeArt";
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
  /** The colour behind the face: a photo in a shape shows through the shape alone, its corners covered in it. */
  around?: ColorValue | undefined;
  /** What sits on the face in the initials' place: a glyph. */
  glyph?: ReactNode;
};

/** The circle (or an expressive shape) with the initials or a glyph, and the photo over it. */
export function Face(props: r<FaceProps>) {
  const theme = useTheme();
  const content = props.glyph ?? (
    <Initials name={props.name} size={props.initials} ink={props.ink} />
  );
  if (props.shape !== undefined && props.shape !== "circle")
    return (
      <View {...HIDDEN} style={{ width: props.size, height: props.size }}>
        <ExpressiveShape
          shape={props.shape}
          size={props.size}
          fill={props.fill}
        >
          {content}
        </ExpressiveShape>
        {props.photo === undefined ? null : (
          <>
            <Photo uri={props.photo} onError={props.onPhotoError} />
            <ShapeCutout
              shape={props.shape}
              size={props.size}
              around={props.around ?? "transparent"}
            />
          </>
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
