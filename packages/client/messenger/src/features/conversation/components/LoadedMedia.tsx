import type { TimelineEvent } from "@common/contracts/native/read-model";
import { useRouter } from "expo-router";
import type { ReadConnection } from "../../../native/read-model";
import { useMediaImage } from "../../media/api";
import { useAttachmentOpener } from "../../media/attachment-opener";
import { mediaViewerRoute } from "../../media/routes";
import { MessageMedia, type PhotoFrame } from "./MessageMedia";

// The media views with their reads: the screens place these, and the
// render-only views above take what they read.

function TimelinePhoto(
  props: r<{ connection: ReadConnection; handle: string; frame: PhotoFrame }>,
) {
  const router = useRouter();
  const image = useMediaImage(props.connection, props.handle);
  return (
    <MessageMedia
      kind="image"
      image={image}
      frame={props.frame}
      onOpen={() =>
        router.push(mediaViewerRoute(props.connection.network, props.handle))
      }
    />
  );
}

/** A file, a video or a voice message: read when tapped, and handed to the system's viewer. */
function TimelineFile(
  props: r<{
    connection: ReadConnection;
    event: TimelineEvent;
    frame: PhotoFrame;
  }>,
) {
  const opener = useAttachmentOpener(props.connection);
  return (
    <MessageMedia
      kind={props.event.mediaKind}
      image={null}
      frame={props.frame}
      onOpen={() => opener.open(props.event)}
      busy={opener.busy}
    />
  );
}

/**
 * A timeline message's attachment, if it has one: a photo read when on
 * screen, which opens the photo viewer, or the name of what it is, which reads
 * nothing until it is tapped.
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
    <TimelineFile
      connection={props.connection}
      event={event}
      frame={props.frame}
    />
  );
}
