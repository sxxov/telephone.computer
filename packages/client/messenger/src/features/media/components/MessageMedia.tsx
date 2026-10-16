import { Image, StyleSheet, Text, View } from "react-native";
import type { MediaImage } from "../api";
import { mediaLabel, unavailableText } from "../labels";

// A photo shows in a frame of this size, filled and cropped, so its row
// keeps its height while the photo is read and when it draws: the timeline
// never moves under the reader.
const PHOTO_WIDTH = 220;
const PHOTO_HEIGHT = 165;

export type MessageMediaProps = {
  /** The attachment's kind (TimelineEvent.mediaKind). */
  kind: string | null;
  /** A photo's read; null for the other kinds, which are named, not read. */
  image: MediaImage | null;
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
    <View style={styles.photo}>
      {image.uri === null ? (
        <Text style={styles.waiting}>Loading photo…</Text>
      ) : (
        <Image
          key={image.attempt}
          source={{ uri: image.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          accessible={image.drawn}
          accessibilityRole="image"
          accessibilityLabel={image.drawn ? "Photo" : undefined}
          onLoad={image.onLoad}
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
    height: PHOTO_HEIGHT,
    marginBottom: 4,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "#c9d6df",
  },
  waiting: { color: "#35454f", fontSize: 14 },
});
