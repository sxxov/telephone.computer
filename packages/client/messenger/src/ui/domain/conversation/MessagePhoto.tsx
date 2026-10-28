import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import { MEDIA } from "../../theme/media";
import { concentric, cornerStyle } from "../../theme/radius";
import { useTheme } from "../../theme/useTheme";
import type { PhotoFrame } from "./bubbleTypes";
import { pictureCacheKey } from "./pictureKey";

export type MessagePhotoProps = {
  /** The frame it fills in its bubble: its corners, and the time drawn on it when no caption carries it. */
  frame: PhotoFrame;
  /** The photo's file; null until it is read, when the placeholder stands in. */
  uri: string | null;
  /** Changes when a failed file is read again, so the picture loads anew. */
  version?: number;
  /** The picture has drawn: only then is it labelled for a screen reader, so the label means the photo shows. */
  drawn: boolean;
  /** Why the photo cannot be shown, in place of the placeholder's icon. */
  note?: string;
  /** What a screen reader says for a drawn photo: "Photo". */
  label: string;
  onLoad?: () => void;
  onError?: () => void;
  /** Opens the photo in the viewer; without it, or while there is nothing to open, the photo is only shown. */
  onOpen?: () => void;
  /** What a screen reader says for the button that opens it: "Open photo". */
  openLabel: string;
};

/** The time on a photo, in a small translucent dark pill at its bottom-right corner. */
function TimePill(props: r<{ frame: PhotoFrame }>) {
  const theme = useTheme();
  const { pill } = MEDIA.photo;
  if (props.frame.pill === null) return null;
  return (
    <View
      style={{
        position: "absolute",
        right: pill.inset,
        bottom: pill.inset,
        paddingHorizontal: pill.padH,
        paddingVertical: pill.padV,
        borderRadius: Math.max(
          pill.minRadius,
          concentric(props.frame.corners.bottomRight, pill.inset),
        ),
        backgroundColor: theme.color.scrim.media,
      }}
    >
      <Text textStyle="micro" tone="onMedia">
        {props.frame.pill}
      </Text>
    </View>
  );
}

/** What stands in for a photo: the Image icon until it draws, or why it cannot. */
function Placeholder(props: r<{ note: string | undefined }>) {
  return props.note === undefined ? (
    <Icon name="photo" size="hero" tone="secondary" />
  ) : (
    <Text textStyle="supporting" tone="secondary" align="center">
      {props.note}
    </Text>
  );
}

/**
 * A photo in a message (ui.md 3.2): a 4:3 frame on the neutral photo
 * placeholder, the same size while it is read and once it draws, with the
 * Image icon until the picture is there, or the reason it cannot be shown.
 * The time sits in a pill on its corner, concentric with the photo's. A tap
 * opens it where the message can open it.
 */
export function MessagePhoto(props: r<MessagePhotoProps>) {
  const theme = useTheme();
  const { frame } = props;
  // A photo that cannot be shown shows its note, whatever file there is.
  const uri = props.note === undefined ? props.uri : null;
  const box = (
    <View
      style={[
        {
          width: "100%",
          aspectRatio: MEDIA.photo.aspect,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          padding: theme.spacing[3],
          backgroundColor: theme.color.content.photoPlaceholder,
        },
        cornerStyle(frame.corners),
      ]}
    >
      {uri === null ? (
        <Placeholder note={props.note} />
      ) : (
        <Image
          // A new version is a new source, so a failed file is loaded again; a recycled row never shows the last photo.
          source={{ uri, cacheKey: pictureCacheKey(uri, props.version) }}
          recyclingKey={uri}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessible={props.drawn}
          accessibilityRole="image"
          {...(props.drawn ? { accessibilityLabel: props.label } : {})}
          {...(props.onLoad === undefined ? {} : { onLoad: props.onLoad })}
          {...(props.onError === undefined ? {} : { onError: props.onError })}
        />
      )}
      <TimePill frame={frame} />
    </View>
  );
  if (props.onOpen === undefined || uri === null) return box;
  return (
    <View style={[cornerStyle(frame.corners), { overflow: "hidden" }]}>
      <Touchable onPress={props.onOpen} accessibilityLabel={props.openLabel}>
        {box}
      </Touchable>
    </View>
  );
}
