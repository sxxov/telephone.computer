import type { TimelineEvent } from "@common/contracts/native/read-model";
import { useMediaImage } from "../../media/api";
import type { ReadConnection } from "../../../native/read-model";
import { videoLabel } from "../gallery";
import { ThumbnailView } from "./ThumbnailView";

function PhotoThumbnail(
  props: r<{ connection: ReadConnection; handle: string; size: number }>,
) {
  const image = useMediaImage(props.connection, props.handle);
  return <ThumbnailView image={image} label="Photo" size={props.size} />;
}

/**
 * The square of one gallery message: a photo is read from the source when it
 * is on screen, a video has no picture and says what it is.
 */
export function Thumbnail(
  props: r<{
    connection: ReadConnection;
    event: TimelineEvent;
    size: number;
  }>,
) {
  const { event } = props;
  if (event.media !== null && event.mediaKind === "image")
    return (
      <PhotoThumbnail
        connection={props.connection}
        handle={event.media}
        size={props.size}
      />
    );
  return (
    <ThumbnailView
      image={null}
      label={videoLabel(event.mediaDurationMs)}
      size={props.size}
    />
  );
}
