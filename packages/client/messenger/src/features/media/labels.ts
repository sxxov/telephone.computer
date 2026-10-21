import type { ReadMediaResponse } from "@common/contracts/native/media";

// Avatars and attachments read from the source on demand (M3d): what the app
// shows while one is read, when it is ready, and when it is not available.

/** How one media read stands for the screens. */
export type MediaState =
  | { readonly kind: "waiting" }
  | {
      readonly kind: "ready";
      readonly uri: string;
      /** The file's media type, which names its extension to the system; null when the connector did not say. */
      readonly mime: string | null;
    }
  | { readonly kind: "unavailable"; readonly code: string };

/** A read not started, still loading, or ready; or why not available. */
export function mediaState(
  response: r<ReadMediaResponse> | undefined,
): MediaState {
  if (response?.state === "ready" && response.uri !== null)
    return { kind: "ready", uri: response.uri, mime: response.mime };
  if (response?.state === "unavailable")
    return { kind: "unavailable", code: response.code ?? "failed" };
  return { kind: "waiting" };
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  image: "Photo",
  sticker: "Sticker",
  video: "Video",
  audio: "Audio",
  voice: "Voice message",
  file: "File",
};

/** What an attachment is called where it is not shown (TimelineEvent.mediaKind). */
export function mediaLabel(kind: string | null): string {
  return (kind === null ? undefined : KIND_LABELS[kind]) ?? "Attachment";
}

/** Why a photo is not shown. */
function unavailableText(code: string): string {
  return code === "too_large"
    ? "Photo too large to show here"
    : "Photo not available";
}

/**
 * Why a photo that was read cannot be shown, or undefined while it can be or
 * is still being read: its read came back unavailable, or the file would not
 * draw twice (`useMediaImage` gives up after the second failure).
 */
export function photoFailure(
  image: r<{ state: MediaState; uri: string | null; attempt: number }>,
): string | undefined {
  const failed =
    image.state.kind === "unavailable" ||
    (image.uri === null && image.attempt > 1);
  if (!failed) return undefined;
  return unavailableText(
    image.state.kind === "unavailable" ? image.state.code : "failed",
  );
}
