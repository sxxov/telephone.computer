import { Image } from "expo-image";
import { Pressable, StyleSheet, View } from "react-native";
import { hitSlopFor } from "../../../ui/components/hit";
import { Icon } from "../../../ui/components/Icon";
import { pressFeedback } from "../../../ui/components/press";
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
  /** Opens the attachment: a photo's viewer, or a file in the system's viewer. Without it the attachment is only shown. */
  onOpen?: () => void;
  /** The attachment was asked for and is on its way (a file's download); it cannot be asked for again. */
  busy?: boolean;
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
        backgroundColor: theme.tokens.mediaScrim,
      }}
    >
      <Text role="micro" color="fixedForeground">
        {props.frame.pill}
      </Text>
    </View>
  );
}

/** What stands in for a photo: the Image icon until it draws, or why it cannot. */
function Placeholder(props: r<{ note: string | null }>) {
  return props.note === null ? (
    <Icon name="photo" size={PHOTO_ICON} color="mutedForeground" />
  ) : (
    <Text role="callout" color="mutedForeground" center>
      {props.note}
    </Text>
  );
}

/**
 * What the other kinds of attachment are: the name of what it is (a voice
 * message, a video, a file), which opens in the system's viewer when tapped,
 * and says so while it is on its way.
 */
function NamedFile(props: r<MessageMediaProps>) {
  const theme = useTheme();
  const label = mediaLabel(props.kind);
  const content = (
    <>
      <Icon name="document" size={18} color="mutedForeground" />
      <Text role="callout" color="mutedForeground">
        {props.busy === true ? "Opening…" : label}
      </Text>
    </>
  );
  const row = {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  } as const;
  if (props.onOpen === undefined) return <View style={row}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${label}`}
      accessibilityState={{ busy: props.busy === true }}
      disabled={props.busy === true}
      hitSlop={hitSlopFor(theme, { height: theme.type.callout.lineHeight })}
      onPress={props.onOpen}
      {...pressFeedback(theme, row)}
    >
      {content}
    </Pressable>
  );
}

/**
 * A message's attachment: a photo read from the source, filling the bubble at
 * 4:3 (a tap opens the photo viewer), or the name of what it is (a voice
 * message, a video, a file). Only a drawn photo is labelled "Photo", so the
 * label on screen means the photo shows.
 */
export function MessageMedia(props: r<MessageMediaProps>) {
  const theme = useTheme();
  const { image } = props;
  if (props.kind !== "image" || image === null) return <NamedFile {...props} />;
  const failed =
    image.state.kind === "unavailable" ||
    (image.uri === null && image.attempt > 1);
  const note = failed
    ? unavailableText(
        image.state.kind === "unavailable" ? image.state.code : "failed",
      )
    : null;
  const box = (
    <View
      style={[
        {
          width: "100%",
          aspectRatio: 4 / 3,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          padding: theme.space.md,
          backgroundColor: theme.tokens.photoPlaceholder,
        },
        cornerStyle(props.frame.corners),
      ]}
    >
      {image.uri === null || failed ? (
        <Placeholder note={note} />
      ) : (
        <Image
          // A new attempt is a new source, so a failed file is loaded again; a recycled row never shows the last photo.
          source={{ uri: image.uri, cacheKey: String(image.attempt) }}
          recyclingKey={image.uri}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessible={image.drawn}
          accessibilityRole="image"
          {...(image.drawn ? { accessibilityLabel: "Photo" } : {})}
          onLoad={image.onLoad}
          onError={image.onError}
        />
      )}
      <TimePill frame={props.frame} />
    </View>
  );
  if (props.onOpen === undefined || image.uri === null || failed) return box;
  const feedback = pressFeedback(theme, {});
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel="Open photo"
      onPress={props.onOpen}
      android_ripple={feedback.android_ripple}
      style={(state) => [
        cornerStyle(props.frame.corners),
        { overflow: "hidden" },
        feedback.style(state),
      ]}
    >
      {box}
    </Pressable>
  );
}
