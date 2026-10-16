import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { ReadConnection } from "../../../native/read-model";
import { useMediaImage } from "../api";
import { Avatar } from "./Avatar";
import { MessageMedia } from "./MessageMedia";

// The media views with their reads: the screens place these, and the
// render-only views above take what they read.

/** A chat's or person's avatar, read from the source when on screen. */
export function ChatAvatar(
  props: r<{
    connection: ReadConnection;
    handle: string | null;
    name: string;
    size: number;
  }>,
) {
  const image = useMediaImage(props.connection, props.handle);
  return <Avatar name={props.name} image={image} size={props.size} />;
}

function TimelinePhoto(
  props: r<{ connection: ReadConnection; handle: string }>,
) {
  const image = useMediaImage(props.connection, props.handle);
  return <MessageMedia kind="image" image={image} />;
}

/**
 * A timeline message's attachment, if it has one: a photo read when on
 * screen, or the name of what it is, which reads nothing.
 */
export function TimelineMedia(
  props: r<{ connection: ReadConnection; event: TimelineEvent }>,
) {
  const { event } = props;
  if (event.media === null || event.removed) return null;
  if (event.mediaKind === "image")
    return <TimelinePhoto connection={props.connection} handle={event.media} />;
  return <MessageMedia kind={event.mediaKind} image={null} />;
}
