import type { TimelineEvent } from "@common/contracts/native/read-model";
import { useEffect, useRef, useState } from "react";
import type { ReadConnection } from "../../native/read-model";
import { useMedia } from "./api";
import { presentAttachment } from "./open-attachment";

/** What opening an attachment needs of its message: the handle to read, and the name and kind its copy is given. */
type Attachment = r<Pick<TimelineEvent, "media" | "mediaName" | "mediaKind">>;

/**
 * Attachments that are not photos (a file, a video, a voice message), opened in
 * the system's viewer when the person taps one. Nothing is read while a row
 * scrolls past; `open` starts the read (the source's download) for that
 * attachment, waits for it, and then hands the file over, or says why it cannot.
 * A file that failed before is read again by the tap. One is asked for at a
 * time: `busy` is true from the tap until then, and a tap meanwhile is ignored.
 */
export function useAttachmentOpener(connection: r<ReadConnection> | null): {
  busy: boolean;
  open: (attachment: Attachment) => void;
} {
  const [asked, setAsked] = useState<{
    attachment: Attachment;
    at: number;
  } | null>(null);
  const retried = useRef(false);
  const media = useMedia(
    connection,
    asked?.attachment.media ?? null,
    asked !== null,
  );
  const { state, updatedAt } = media;
  useEffect(() => {
    if (asked === null || state.kind === "waiting") return;
    if (state.kind === "unavailable" && updatedAt < asked.at) {
      // A failure from before the tap is not the answer to it: read again, once.
      if (!retried.current) {
        retried.current = true;
        media.retry();
      }
      return;
    }
    setAsked(null);
    void presentAttachment(state, asked.attachment);
  }, [asked, state, updatedAt, media]);
  return {
    busy: asked !== null,
    open: (attachment: Attachment) => {
      if (asked !== null) return;
      retried.current = false;
      setAsked({ attachment, at: Date.now() });
    },
  };
}
