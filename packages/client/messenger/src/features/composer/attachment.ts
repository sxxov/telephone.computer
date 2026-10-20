import {
  NATIVE_FILE_NAME_MAX_LENGTH,
  NATIVE_SEND_ATTACHMENT_MAX_BYTES,
} from "@common/contracts/limits";
import type { SendAttachmentSummary } from "@common/contracts/native/send";
import type { DraftAttachment } from "../../data/drafts";
import { bytesText } from "../../lib/format";

/** What the person can attach (M8). */
export type AttachChoice = "photo" | "file" | "location";

/** A file a picker handed over: a copy the app holds, as a file URI. */
type PickedFile = {
  readonly uri: string;
  readonly name: string;
  readonly kind: "image" | "video" | "file";
  readonly mime?: string | undefined;
  readonly size?: number | undefined;
};

/** The phone's pickers; null is a person who backed out, "denied" a refused permission. */
export type Pickers = {
  photo(): Promise<PickedFile | null>;
  file(): Promise<PickedFile | null>;
  location(): Promise<
    { latitude: number; longitude: number } | "denied" | null
  >;
};

export type Attached =
  | { kind: "attached"; attachment: DraftAttachment }
  | { kind: "cancelled" }
  | { kind: "problem"; problem: string };

const MEDIA_TYPE = /^[a-z]{1,32}\/[a-z0-9][a-z0-9.+-]{0,95}$/;
const MICRODEGREES = 1_000_000;

function problem(text: string): Attached {
  return { kind: "problem", problem: text };
}

/** The last part of a file URI, as a name when the picker gave none. */
function nameFromUri(uri: string): string {
  const last = uri.slice(uri.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(last);
  } catch (error) {
    // A name with a stray % stays as it is.
    if (error instanceof URIError) return last;
    throw error;
  }
}

function fileAttachment(file: r<PickedFile>): Attached {
  if (file.size !== undefined && file.size > NATIVE_SEND_ATTACHMENT_MAX_BYTES)
    return problem(
      `That file is too large to send. The limit is ${bytesText(NATIVE_SEND_ATTACHMENT_MAX_BYTES)}.`,
    );
  if (!file.uri.startsWith("file:///"))
    return problem("That file cannot be read from this phone.");
  const name = (file.name === "" ? nameFromUri(file.uri) : file.name).slice(
    0,
    NATIVE_FILE_NAME_MAX_LENGTH,
  );
  if (name === "") return problem("That file has no name.");
  return {
    kind: "attached",
    attachment: {
      file: {
        kind: file.kind,
        uri: file.uri,
        name,
        // The runtime reads the type from the file when it is not stated.
        ...(file.mime !== undefined && MEDIA_TYPE.test(file.mime)
          ? { mime: file.mime }
          : {}),
      },
    },
  };
}

function placeAttachment(
  place: r<{ latitude: number; longitude: number }>,
): Attached {
  const latitudeE6 = Math.round(place.latitude * MICRODEGREES);
  const longitudeE6 = Math.round(place.longitude * MICRODEGREES);
  if (
    !Number.isSafeInteger(latitudeE6) ||
    !Number.isSafeInteger(longitudeE6) ||
    Math.abs(latitudeE6) > 90 * MICRODEGREES ||
    Math.abs(longitudeE6) > 180 * MICRODEGREES
  )
    return problem("Your location could not be read. Try again.");
  return {
    kind: "attached",
    attachment: { location: { latitudeE6, longitudeE6 } },
  };
}

/** Lets the person pick what to attach and turns it into a draft attachment. */
export async function attach(
  choice: AttachChoice,
  pickers: r<Pickers>,
): Promise<Attached> {
  if (choice === "location") {
    const place = await pickers.location();
    if (place === "denied")
      return problem("Allow location access to send where you are.");
    return place === null ? { kind: "cancelled" } : placeAttachment(place);
  }
  const file = await (choice === "photo" ? pickers.photo() : pickers.file());
  return file === null ? { kind: "cancelled" } : fileAttachment(file);
}

const KIND_LABELS = {
  image: "Photo",
  video: "Video",
  audio: "Audio",
  file: "File",
  location: "Location",
} as const;

/** What an attachment is called where it is listed: its kind, then its name. */
export function attachmentLabel(summary: r<SendAttachmentSummary>): string {
  const kind = KIND_LABELS[summary.kind];
  return summary.name === null ? kind : `${kind}: ${summary.name}`;
}

/** The label of a draft's attachment. */
export function draftAttachmentLabel(attachment: r<DraftAttachment>): string {
  return attachmentLabel(
    "file" in attachment
      ? { kind: attachment.file.kind, name: attachment.file.name }
      : { kind: "location", name: null },
  );
}
