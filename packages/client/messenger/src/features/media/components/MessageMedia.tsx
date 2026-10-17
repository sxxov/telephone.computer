import { Image, StyleSheet, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import {
  concentric,
  cornerStyle,
  type CornerRadii,
} from "../../../ui/theme/radius";
import { useTheme } from "../../../ui/theme/useTheme";
import type { MediaImage } from "../api";
import { mediaLabel, unavailableText } from "../labels";

/** The photo's frame in its bubble: its corners (concentric with the bubble's), and the time on it when no caption carries it. */
export type PhotoFrame = { corners: CornerRadii; pill: string | null };

/** The time pill sits this far in from the photo's corner; its own corner is concentric, never squarer than this. */
const PILL_INSET = 6;
const PILL_MIN_RADIUS = 6;
const PHOTO_ICON = 44;

export type MessageMediaProps = {
  /** The attachment's kind (TimelineEvent.mediaKind). */
  kind: string | null;
  /** A photo's read; null for the other kinds, which are named, not read. */
  image: MediaImage | null;
  frame: PhotoFrame;
};

/** The time on a photo, in a small translucent dark pill. */
function TimePill(props: r<{ frame: PhotoFrame }>) {
  const theme = useTheme();
  if (props.frame.pill === null) return null;
  return (
    <View
      style={{
        position: "absolute",
        right: PILL_INSET,
        bottom: PILL_INSET,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: Math.max(
          PILL_MIN_RADIUS,
          concentric(props.frame.corners.bottomRight, PILL_INSET),
        ),
        backgroundColor: theme.colors.mediaScrim,
      }}
    >
      <Text role="micro" color="onFixed">
        {props.frame.pill}
      </Text>
    </View>
  );
}

/** What stands in for a photo: the Image icon until it draws, or why it cannot. */
function Placeholder(props: r<{ note: string | null }>) {
  return props.note === null ? (
    <Icon name="photo" size={PHOTO_ICON} color="labelSecondary" />
  ) : (
    <Text role="callout" color="labelSecondary" center>
      {props.note}
    </Text>
  );
}

/**
 * A message's attachment: a photo read from the source, filling the bubble at
 * 4:3, or the name of what it is (a voice message, a video, a file). Only a
 * drawn photo is labelled "Photo", so the label on screen means the photo shows.
 */
export function MessageMedia(props: r<MessageMediaProps>) {
  const theme = useTheme();
  const { image } = props;
  if (props.kind !== "image" || image === null)
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name="document" size={18} color="labelSecondary" />
        <Text role="callout" color="labelSecondary">
          {mediaLabel(props.kind)}
        </Text>
      </View>
    );
  const failed =
    image.state.kind === "unavailable" ||
    (image.uri === null && image.attempt > 1);
  const note = failed
    ? unavailableText(
        image.state.kind === "unavailable" ? image.state.code : "failed",
      )
    : null;
  return (
    <View
      style={[
        {
          width: "100%",
          aspectRatio: 4 / 3,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          padding: theme.space.md,
          backgroundColor: theme.colors.photoPlaceholder,
        },
        cornerStyle(props.frame.corners),
      ]}
    >
      {image.uri === null || failed ? (
        <Placeholder note={note} />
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
      <TimePill frame={props.frame} />
    </View>
  );
}
