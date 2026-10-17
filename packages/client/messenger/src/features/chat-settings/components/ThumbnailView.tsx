import { Image, StyleSheet, View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { MediaImage } from "../../media/api";

type ThumbnailViewProps = {
  /** The photo's read; null for a video, which has no picture to read. */
  image: MediaImage | null;
  /** What a screen reader says, and what a tile without a picture shows. */
  label: string;
  size: number;
};

/**
 * One square of a photo or video: the photo once it draws, else a plain tile
 * that names it. Render-only; `Thumbnail` reads the photo.
 */
export function ThumbnailView(props: r<ThumbnailViewProps>) {
  const theme = useTheme();
  const { image } = props;
  const drawable = image !== null && image.uri !== null;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={props.label}
      style={{
        width: props.size,
        height: props.size,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: theme.radius.inlineCardInner,
        backgroundColor: theme.colors.photoPlaceholder,
      }}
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
        <Text role="caption" color="labelSecondary" center>
          {image === null ? props.label : ""}
        </Text>
      )}
    </View>
  );
}
