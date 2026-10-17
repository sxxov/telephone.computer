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
export function unavailableText(code: string): string {
  return code === "too_large"
    ? "Photo too large to show here"
    : "Photo not available";
}

/** Up to two initials of a name, for a chat or person with no photo. */
export function initials(name: string): string {
  const firsts = name
    .split(/\s+/u)
    .map((word: string) => /\p{L}/u.exec(word)?.[0] ?? "")
    .filter((letter: string) => letter !== "");
  const picked =
    firsts.length > 1 ? `${firsts[0] ?? ""}${firsts.at(-1) ?? ""}` : firsts[0];
  return (picked ?? name.trim().slice(0, 1)).toUpperCase();
}
