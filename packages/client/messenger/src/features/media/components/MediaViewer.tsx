import { Image } from "expo-image";
import { View, useWindowDimensions } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { MediaImage } from "../api";
import { unavailableText } from "../labels";
import { ZoomPan } from "./ZoomPan";
import { ZoomScroll } from "./ZoomScroll";

/**
 * The full-screen photo (NU-08): the photo fitted to the screen on the page
 * colour, which pinches to zoom and closes by a pull down, with the system's
 * zoom on iOS and a touch-driven one on Android. While the photo is read it
 * shows the wait, and a photo that cannot be shown says why.
 */
export function MediaViewer(
  props: r<{ image: MediaImage; onClose: () => void }>,
) {
  const theme = useTheme();
  const size = useWindowDimensions();
  const { image } = props;
  const failed =
    image.state.kind === "unavailable" ||
    (image.uri === null && image.attempt > 1);
  const Zoom = theme.platform === "ios" ? ZoomScroll : ZoomPan;
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.tokens.background,
      }}
    >
      {failed ? (
        <Text role="callout" color="mutedForeground" center>
          {unavailableText(
            image.state.kind === "unavailable" ? image.state.code : "failed",
          )}
        </Text>
      ) : image.uri === null ? (
        <ActivityLabel label="Loading photo…" />
      ) : (
        <Zoom size={size} onClose={props.onClose}>
          <Image
            source={{ uri: image.uri, cacheKey: String(image.attempt) }}
            style={{ width: size.width, height: size.height }}
            contentFit="contain"
            accessibilityRole="image"
            accessibilityLabel="Photo"
            onLoad={image.onLoad}
            onError={image.onError}
          />
        </Zoom>
      )}
    </View>
  );
}
