import { Image, StyleSheet, Text, View } from "react-native";
import type { MediaImage } from "../api";
import { mediaLabel, unavailableText } from "../labels";

// A photo is as wide as this; its height follows the photo once it drew.
const PHOTO_WIDTH = 220;

export type MessageMediaProps = {
  /** The attachment's kind (TimelineEvent.mediaKind). */
  kind: string | null;
  /** A photo's read; null for the other kinds, which are named, not read. */
  image: MediaImage | null;
  /** The photo's width over its height, once it drew. */
  aspect: number | null;
  onSize: (width: number, height: number) => void;
};

/**
 * A message's attachment: a photo read from the source, or the name of what
 * it is (a voice message, a video, a file). Only a drawn photo is labelled
 * "Photo", so the label on screen means the photo shows.
 */
export function MessageMedia(props: r<MessageMediaProps>) {
  const { image } = props;
  if (props.kind !== "image" || image === null)
    return <Text style={styles.named}>{mediaLabel(props.kind)}</Text>;
  if (
    image.state.kind === "unavailable" ||
    (image.uri === null && image.attempt > 1)
  )
    return (
      <Text style={styles.named}>
        {unavailableText(
          image.state.kind === "unavailable" ? image.state.code : "failed",
        )}
      </Text>
    );
  return (
    <View
      style={[styles.photo, { aspectRatio: props.aspect ?? 4 / 3 }]}
      accessible={image.uri === null}
      accessibilityLabel={image.uri === null ? "Loading photo" : undefined}
    >
      {image.uri !== null && (
        <Image
          key={image.attempt}
          source={{ uri: image.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          accessible={image.drawn}
          accessibilityRole="image"
          accessibilityLabel={image.drawn ? "Photo" : undefined}
          onLoad={(
            event: r<{
              nativeEvent: { source: { width: number; height: number } };
            }>,
          ) => {
            props.onSize(
              event.nativeEvent.source.width,
              event.nativeEvent.source.height,
            );
            image.onLoad();
          }}
          onError={image.onError}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  named: { color: "#35454f", fontSize: 15, fontStyle: "italic" },
  photo: {
    width: PHOTO_WIDTH,
    marginBottom: 4,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "#c9d6df",
  },
});
