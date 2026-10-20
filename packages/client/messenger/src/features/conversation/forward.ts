import type { ReadMediaResponse } from "@common/contracts/native/media";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import type {
  SendAttachmentRequest,
  SendFile,
  SendMessageRequest,
  SendMessageResponse,
} from "@common/contracts/native/send";
import { NATIVE_FILE_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { mediaLabel } from "../media/labels";
import { notOnThisPhone } from "../../lib/copy";

// Forwarding one message to one chat (M14), on the person's word. A forward is
// an ordinary send: the message's words as a text, or its file, which the
// phone already holds in the media cache, with the words as its caption. It
// goes to one chat the person picked and confirmed, so the platform policy's
// pacing (C130) needs nothing more.

/** What a forwarded message sends: its words alone, or its file with them as the caption. */
export type ForwardSend =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "file";
      readonly caption: string;
      readonly file: SendFile;
    };

/** Whether the message can be forwarded yet, and what it sends, or why not. */
export type ForwardPlan =
  | { readonly kind: "ready"; readonly send: ForwardSend }
  | { readonly kind: "preparing" }
  | { readonly kind: "unavailable"; readonly text: string }
  | { readonly kind: "empty" };

/** The kind a file of each attachment kind is sent as: a sticker as a picture, a voice note as audio. */
const FILE_KINDS: Readonly<Record<string, SendFile["kind"]>> = {
  image: "image",
  sticker: "image",
  video: "video",
  audio: "audio",
  voice: "audio",
  file: "file",
};

/** Whether a message has anything to forward: words, or an attachment. */
export function forwardable(event: r<TimelineEvent>): boolean {
  return !event.removed && (event.text.trim() !== "" || event.media !== null);
}

/** The name a forwarded file goes under when the source gave none: "Photo.jpeg". */
function fileName(event: r<TimelineEvent>, mime: string | null): string {
  if (event.mediaName !== null && event.mediaName !== "")
    return event.mediaName;
  const type = mime?.split("/")[1]?.split(";")[0];
  const label = mediaLabel(event.mediaKind);
  return (type === undefined ? label : `${label}.${type}`).slice(
    0,
    NATIVE_FILE_NAME_MAX_LENGTH,
  );
}

function unreadable(code: string | null): ForwardPlan {
  return {
    kind: "unavailable",
    text:
      code === "too_large"
        ? "This file is too large to forward from here."
        : "This file isn't available to forward right now.",
  };
}

/**
 * What forwarding a message sends. A message with an attachment waits for the
 * phone to hold the file (the media read the screen started), and one whose
 * file cannot be had says so.
 */
export function planForward(
  event: r<TimelineEvent> | null,
  media: r<ReadMediaResponse> | undefined,
): ForwardPlan {
  if (event === null)
    return { kind: "unavailable", text: notOnThisPhone("message") };
  if (event.removed)
    return { kind: "unavailable", text: "This message was removed." };
  if (event.media === null)
    return event.text.trim() === ""
      ? { kind: "empty" }
      : { kind: "ready", send: { kind: "text", text: event.text } };
  if (media === undefined || media.state === "loading")
    return { kind: "preparing" };
  if (media.state === "unavailable" || media.uri === null)
    return unreadable(media.code);
  return {
    kind: "ready",
    send: {
      kind: "file",
      caption: event.text,
      file: {
        kind: FILE_KINDS[event.mediaKind ?? "file"] ?? "file",
        uri: media.uri,
        name: fileName(event, media.mime),
        ...(media.mime === null ? {} : { mime: media.mime }),
      },
    },
  };
}

/** The part of the native bridge a forward sends through. */
export type ForwardBridge = {
  sendMessage(request: r<SendMessageRequest>): Promise<SendMessageResponse>;
  sendAttachment(
    request: r<SendAttachmentRequest>,
  ): Promise<SendMessageResponse>;
};

/** The chat a forward goes to, on the connection that holds it. */
export type ForwardTarget = {
  readonly network: SendMessageRequest["network"];
  readonly connectionId: string;
  readonly generation: string;
  readonly accountId: string;
  readonly conversationId: string;
};

/**
 * Sends the message to the chat under a new command id, as a person's own
 * send. `unavailable` means the source could not take it now and nothing was
 * saved, so the person can forward it again; `refused` means the chat can
 * never take it.
 */
export async function sendForward(
  bridge: r<ForwardBridge>,
  target: r<ForwardTarget>,
  send: r<ForwardSend>,
  commandId: string,
): Promise<"sent" | "unavailable" | "refused"> {
  const answer =
    send.kind === "text"
      ? await bridge.sendMessage({ ...target, commandId, text: send.text })
      : await bridge.sendAttachment({
          ...target,
          commandId,
          ...(send.caption === "" ? {} : { caption: send.caption }),
          file: send.file,
        });
  return answer.outcome === "saved" ? "sent" : answer.outcome;
}
