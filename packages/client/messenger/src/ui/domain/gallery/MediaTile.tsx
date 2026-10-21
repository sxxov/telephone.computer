import { Image, StyleSheet, View } from "react-native";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import { useTheme } from "../../theme/useTheme";

/** A photo as its read gives it: its file, the read's try (a new try loads it anew), and what it reports. */
export type MediaPhoto = {
  uri: string;
  attempt: number;
  onLoad: () => void;
  onError: () => void;
};

export type MediaTileProps = {
  /** What a screen reader says: "Photo", or a video's "Video, 0:42". */
  label: string;
  /** The photo once it is read; until then the tile is the placeholder. */
  photo?: MediaPhoto;
  /** A video has no picture: the tile shows its label instead. */
  video?: boolean;
  /** Opens the photo or video; a tile with none is a picture, not a button. */
  onPress?: () => void;
};

/**
 * One square of a chat's media (ui.md 3.5), as wide as its slot: the photo
 * once it draws, the placeholder until then, and a video's label on the
 * placeholder. Its corners are concentric with the group it sits in. A tile
 * that opens something takes the platform's press feedback.
 */
export function MediaTile(props: r<MediaTileProps>) {
  const theme = useTheme();
  const { photo } = props;
  const face = (
    <View
      accessible={props.onPress === undefined}
      accessibilityRole="image"
      accessibilityLabel={props.label}
      style={{
        width: "100%",
        aspectRatio: 1,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: theme.radius.thumbnail,
        backgroundColor: theme.color.content.photoPlaceholder,
      }}
    >
      {photo === undefined ? null : (
        <Image
          key={photo.attempt}
          source={{ uri: photo.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onLoad={photo.onLoad}
          onError={photo.onError}
        />
      )}
      {photo === undefined && props.video === true ? (
        <Text textStyle="caption" tone="secondary" align="center">
          {props.label}
        </Text>
      ) : null}
    </View>
  );
  if (props.onPress === undefined) return face;
  return (
    <Touchable onPress={props.onPress} accessibilityLabel={props.label}>
      {face}
    </Touchable>
  );
}
