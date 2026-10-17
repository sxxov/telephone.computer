import type { TimelineEvent } from "@common/contracts/native/read-model";
import { useMediaImage } from "../../media/api";
import type { ReadConnection } from "../../../native/read-model";
import { videoLabel } from "../gallery";
import { ThumbnailView } from "./ThumbnailView";

type ThumbnailProps = {
  connection: ReadConnection;
  event: TimelineEvent;
  /** The square's side; without it the tile fills its share of a row. */
  size?: number;
  /** What a press does; the tile shows press feedback either way. */
  onPress?: () => void;
};

function PhotoThumbnail(props: r<ThumbnailProps & { handle: string }>) {
  const image = useMediaImage(props.connection, props.handle);
  return (
    <ThumbnailView
      image={image}
      label="Photo"
      {...(props.size === undefined ? {} : { size: props.size })}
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
    <ThumbnailView
      image={null}
      label={videoLabel(event.mediaDurationMs)}
      {...(props.size === undefined ? {} : { size: props.size })}
      {...(props.onPress === undefined ? {} : { onPress: props.onPress })}
    />
  );
}
