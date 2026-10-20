import { Image } from "react-native";
import { IconButton } from "../../controls/IconButton";
import { Stack } from "../../primitives/Stack";

export type MediaViewerProps = {
  /** The photo's file. */
  uri: string;
  /** What the photo shows, for a screen reader. */
  accessibilityLabel: string;
  onClose: () => void;
};

/** A photo full screen, to zoom. Its shape is UL-21's to settle; stub: the photo and a close button. */
export function MediaViewer(props: r<MediaViewerProps>) {
  return (
    <Stack layout={{ flex: "fill" }}>
      <IconButton
        icon="close"
        accessibilityLabel="Close"
        onPress={props.onClose}
      />
      <Image
        source={{ uri: props.uri }}
        accessibilityLabel={props.accessibilityLabel}
        resizeMode="contain"
        style={{ flex: 1 }}
      />
    </Stack>
  );
}
