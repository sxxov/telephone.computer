import type { TimelineEvent } from "@common/contracts/native/read-model";
import { MediaTile } from "../../../ui";
import type { ReadConnection } from "../../../native/read-model";
import { useMediaImage } from "../../media/api";
import { videoLabel } from "../gallery";

type ThumbnailProps = {
  connection: ReadConnection;
  event: TimelineEvent;
  /** What a press does: opens the photo or video, or the gallery. */
  onPress?: () => void;
};

/** A photo's tile: the photo is read from the source while the tile is on screen. */
function PhotoThumbnail(props: r<ThumbnailProps & { handle: string }>) {
  const image = useMediaImage(props.connection, props.handle);
  return (
    <MediaTile
      label="Photo"
      {...(image.uri === null
        ? {}
        : {
            photo: {
              uri: image.uri,
              attempt: image.attempt,
              onLoad: image.onLoad,
              onError: image.onError,
            },
          })}
      {...(props.onPress === undefined ? {} : { onPress: props.onPress })}
    />
  );
}

/**
 * The square of one gallery message: a photo is read from the source when it
 * is on screen, a video has no picture and says what it is.
 */
export function Thumbnail(props: r<ThumbnailProps>) {
  const { event } = props;
  if (event.media !== null && event.mediaKind === "image")
    return <PhotoThumbnail {...props} handle={event.media} />;
  return (
    <MediaTile
      label={videoLabel(event.mediaDurationMs)}
      video
      {...(props.onPress === undefined ? {} : { onPress: props.onPress })}
    />
  );
}
