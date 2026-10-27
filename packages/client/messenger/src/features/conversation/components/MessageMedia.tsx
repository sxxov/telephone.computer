import { MessageFile, MessagePhoto, type PhotoFrame } from "../../../ui";
import type { MediaImage } from "../../media/api";
import { mediaLabel, photoFailure } from "../../media/labels";

export type { PhotoFrame } from "../../../ui";

export type MessageMediaProps = {
  /** The attachment's kind (TimelineEvent.mediaKind). */
  kind: string | null;
  /** A photo's read; null for the other kinds, which are named, not read. */
  image: MediaImage | null;
  frame: PhotoFrame;
  /** Opens the attachment: a photo's viewer, or a file in the system's viewer. Without it the attachment is only shown. */
  onOpen?: () => void;
  /** The attachment was asked for and is on its way (a file's download); it cannot be asked for again. */
  busy?: boolean;
};

/**
 * What the other kinds of attachment are: the name of what it is (a voice
 * message, a video, a file), which opens in the system's viewer when tapped,
 * and says so while it is on its way.
 */
function NamedFile(props: r<MessageMediaProps>) {
  const label = mediaLabel(props.kind);
  const busy = props.busy === true;
  return (
    <MessageFile
      title={busy ? "Opening…" : label}
      // A voice message or audio is a waveform, not a document (AD0-96).
      icon={
        props.kind === "voice" || props.kind === "audio" ? "voice" : "document"
      }
      openLabel={`Open ${label}`}
      busy={busy}
      {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
    />
  );
}

/**
 * A message's attachment: a photo read from the source, filling the bubble at
 * 4:3 (a tap opens the photo viewer), or the name of what it is (a voice
 * message, a video, a file). Only a drawn photo is labelled "Photo", so the
 * label on screen means the photo shows.
 */
export function MessageMedia(props: r<MessageMediaProps>) {
  const { image } = props;
  if (props.kind !== "image" || image === null) return <NamedFile {...props} />;
  const note = photoFailure(image);
  return (
    <MessagePhoto
      frame={props.frame}
      uri={image.uri}
      version={image.attempt}
      drawn={image.drawn}
      label="Photo"
      openLabel="Open photo"
      onLoad={image.onLoad}
      onError={image.onError}
      {...(note === undefined ? {} : { note })}
      {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
    />
  );
}
