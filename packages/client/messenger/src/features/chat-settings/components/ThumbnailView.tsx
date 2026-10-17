import { Image, Pressable, StyleSheet } from "react-native";
import { Text } from "../../../ui/components/Text";
import { pressFeedback } from "../../../ui/components/press";
import { useTheme } from "../../../ui/theme/useTheme";
import type { MediaImage } from "../../media/api";

type ThumbnailViewProps = {
  /** The photo's read; null for a video, which has no picture to read. */
  image: MediaImage | null;
  /** What a screen reader says, and what a tile without a picture shows. */
  label: string;
  /** The square's side; without it the tile fills its share of a row, as wide as it is tall. */
  size?: number;
  /**
   * What a press does. A tile with none still answers a touch with the
   * platform's press feedback and is read as a picture, not a button.
   */
  onPress?: () => void;
};

/**
 * One square of a photo or video: the photo once it draws, else a plain tile
 * that names it. It is a pressable square with the platform's feedback (dimmed
 * on iOS, a ripple on Android). Render-only; `Thumbnail` reads the photo.
 */
export function ThumbnailView(props: r<ThumbnailViewProps>) {
  const theme = useTheme();
  const { image } = props;
  const drawable = image !== null && image.uri !== null;
  const radius = theme.radius.inlineCardInner;
  const feedback = pressFeedback(theme, { borderRadius: radius });
  const square =
    props.size === undefined
      ? { flex: 1, aspectRatio: 1 }
      : { width: props.size, height: props.size };
  return (
    <Pressable
      accessible
      accessibilityRole={props.onPress === undefined ? "image" : "imagebutton"}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      android_ripple={feedback.android_ripple}
      style={(state) => [
        square,
        {
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radius,
          backgroundColor: theme.tokens.photoPlaceholder,
        },
        feedback.style(state),
      ]}
    >
      {drawable ? (
        <Image
          key={image.attempt}
          source={{ uri: image.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onLoad={image.onLoad}
          onError={image.onError}
        />
      ) : (
        <Text role="caption" color="mutedForeground" center>
          {image === null ? props.label : ""}
        </Text>
      )}
    </Pressable>
  );
}
