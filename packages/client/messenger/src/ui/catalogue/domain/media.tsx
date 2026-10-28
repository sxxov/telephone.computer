import { Stack, useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";
import {
  MediaViewer,
  MessageFile,
  MessagePhoto,
  useBarActions,
  type MediaViewerProps,
  type MessagePhotoProps,
} from "../../index";
import { useBar } from "../../shell/ShellStack";
import { corners } from "../../theme/radius";
import { NOTHING, Variant, Variants } from "../Demo";
import { SAMPLE_PICTURE, SAMPLE_PICTURE_MOON } from "../sampleImage";
import { sampleClock } from "../sampleTime";

const VIEWERS: Readonly<Record<string, MediaViewerProps>> = {
  photo: {
    uri: SAMPLE_PICTURE,
    accessibilityLabel: "Photo",
    loadingLabel: "Loading photo…",
    onClose: NOTHING,
  },
  loading: {
    uri: null,
    accessibilityLabel: "Photo",
    loadingLabel: "Loading photo…",
    onClose: NOTHING,
  },
  failed: {
    uri: null,
    accessibilityLabel: "Photo",
    loadingLabel: "Loading photo…",
    failure: "Photo not available",
    onClose: NOTHING,
  },
};

/** `?open=loading` and `?open=failed` show the viewer's other states; Close and Share are the screen's bar. */
export function MediaViewerPage() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  const bar = useBar();
  const actions = useBarActions({
    close: NOTHING,
    trailing: [{ label: "Share", icon: "share", onPress: NOTHING }],
  });
  const viewer = VIEWERS[open ?? "photo"] ?? VIEWERS.photo;
  return (
    <>
      <Stack.Screen options={{ title: "Photo", ...bar.standard }} />
      {actions}
      {viewer === undefined ? null : <MediaViewer {...viewer} />}
    </>
  );
}

/** A photo's frame in a bubble: the bubble's corner at the bottom-left is the tail's. */
const FRAME = {
  corners: corners({
    topLeft: 15,
    topRight: 15,
    bottomRight: 15,
    bottomLeft: 3,
  }),
  pill: sampleClock(8, 46),
};

const PHOTOS: readonly (MessagePhotoProps & { name: string })[] = [
  {
    name: "Being read: the Image icon on the placeholder, with the time",
    frame: FRAME,
    uri: null,
    drawn: false,
    label: "Photo",
    openLabel: "Open photo",
  },
  {
    name: "Drawn: opens the viewer",
    frame: FRAME,
    uri: SAMPLE_PICTURE,
    drawn: true,
    label: "Photo",
    openLabel: "Open photo",
    onOpen: NOTHING,
  },
  {
    name: "With a caption: no pill, and its own picture",
    frame: { ...FRAME, pill: null },
    uri: SAMPLE_PICTURE_MOON,
    drawn: true,
    label: "Photo",
    openLabel: "Open photo",
  },
  {
    name: "Cannot be shown: says why, opens nothing",
    frame: FRAME,
    uri: null,
    drawn: false,
    note: "Photo too large to show here",
    label: "Photo",
    openLabel: "Open photo",
    onOpen: NOTHING,
  },
];

/** A photo as a bubble would hold it: about the width of a message. */
function Held(props: r<{ children: ReactNode }>) {
  return <View style={{ width: 300 }}>{props.children}</View>;
}

export function MessagePhotoPage() {
  return (
    <Variants>
      {PHOTOS.map(({ name, ...photo }) => (
        <Variant key={name} name={name}>
          <Held>
            <MessagePhoto {...photo} />
          </Held>
        </Variant>
      ))}
    </Variants>
  );
}

export function MessageFilePage() {
  return (
    <Variants>
      <Variant name="Only named">
        <MessageFile title="Voice message" icon="voice" />
      </Variant>
      <Variant name="Opens in the system's viewer">
        <MessageFile title="File" openLabel="Open File" onOpen={NOTHING} />
      </Variant>
      <Variant name="On its way">
        <MessageFile
          title="Opening…"
          openLabel="Open Video"
          onOpen={NOTHING}
          busy
        />
      </Variant>
    </Variants>
  );
}
