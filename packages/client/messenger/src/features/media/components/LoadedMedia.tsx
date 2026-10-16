import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { ReadConnection } from "../../../native/read-model";
import { useMediaImage } from "../api";
import { MessageMedia, type PhotoFrame } from "./MessageMedia";

// The media views with their reads: the screens place these, and the
// render-only views above take what they read.

function TimelinePhoto(
  props: r<{ connection: ReadConnection; handle: string; frame: PhotoFrame }>,
) {
  const image = useMediaImage(props.connection, props.handle);
  return <MessageMedia kind="image" image={image} frame={props.frame} />;
}

/**
 * A timeline message's attachment, if it has one: a photo read when on
 * screen, or the name of what it is, which reads nothing.
 */
export function TimelineMedia(
  props: r<{
    connection: ReadConnection;
    event: TimelineEvent;
    frame: PhotoFrame;
  }>,
) {
  const { event } = props;
  if (event.media === null || event.removed) return null;
  if (event.mediaKind === "image")
    return (
      <TimelinePhoto
        connection={props.connection}
        handle={event.media}
        frame={props.frame}
      />
    );
  return (
    <MessageMedia kind={event.mediaKind} image={null} frame={props.frame} />
  );
}
