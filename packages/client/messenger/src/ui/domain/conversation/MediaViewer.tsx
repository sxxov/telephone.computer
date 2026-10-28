import { Image } from "expo-image";
import { useWindowDimensions, View } from "react-native";
import { Spinner } from "../../feedback/Spinner";
import { Box } from "../../primitives/Box";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { MediaZoomAndroid } from "./MediaZoomAndroid";
import { MediaZoomIos } from "./MediaZoomIos";
import { pictureCacheKey } from "./pictureKey";

export type MediaViewerProps = {
  /** The photo's file; null while it is being read. */
  uri: string | null;
  /** Changes when a failed file is read again, so the picture loads anew. */
  version?: number;
  /** What a screen reader says for the photo: "Photo". */
  accessibilityLabel: string;
  /** What shows while the photo is being read: "Loading photo…". */
  loadingLabel: string;
  /** Why the photo cannot be shown: shown in its place. */
  failure?: string;
  onLoad?: () => void;
  onError?: () => void;
  /** A pull down on the photo at rest closes the viewer; the bar's Close does the same. */
  onClose: () => void;
};

/**
 * One photo, full screen (ui.md 3.2): fitted to the screen on the page
 * colour, pinched to zoom, moved when zoomed, closed by a pull down at rest.
 * iOS zooms with the system's scroll view, Android with gesture-handler and
 * Reanimated. While the photo is read it shows the wait, and one that cannot
 * be shown says why. The bar around it (Close, Share) is the screen's.
 */
export function MediaViewer(props: r<MediaViewerProps>) {
  const theme = useTheme();
  const size = useWindowDimensions();
  const Zoom = theme.platform === "ios" ? MediaZoomIos : MediaZoomAndroid;
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.color.surface.screen.base,
      }}
    >
      {props.failure !== undefined ? (
        <Box padding="screenMargin">
          <Text textStyle="body" tone="secondary" align="center">
            {props.failure}
          </Text>
        </Box>
      ) : props.uri === null ? (
        <Spinner size="large" label={props.loadingLabel} />
      ) : (
        <Zoom size={size} onClose={props.onClose}>
          <Image
            source={{
              uri: props.uri,
              cacheKey: pictureCacheKey(props.uri, props.version),
            }}
            style={{ width: size.width, height: size.height }}
            contentFit="contain"
            accessibilityRole="image"
            accessibilityLabel={props.accessibilityLabel}
            {...(props.onLoad === undefined ? {} : { onLoad: props.onLoad })}
            {...(props.onError === undefined ? {} : { onError: props.onError })}
          />
        </Zoom>
      )}
    </View>
  );
}
