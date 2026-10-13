import { AppError } from "@server/common/platform/errors";

// Adapted from legacy/tests/integration/openai-vision-*.ts: describe_media sends one
// image as a data URL to the Responses API.

const IMAGE_MEDIA_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const);
type ImageMediaType = typeof IMAGE_MEDIA_TYPES extends Set<infer T> ? T : never;
export type ImageInput = { mediaType: ImageMediaType; bytes: Uint8Array };

// Base64 of a 12 MiB image stays under the 16 MiB window buffer (target §12).
export const IMAGE_MAX_BYTES = 12 * 1024 * 1024;

/** Whether `describe_media` takes images of this media type. */
export function isImageMediaType(
  mediaType: string,
): mediaType is ImageMediaType {
  return (IMAGE_MEDIA_TYPES as ReadonlySet<string>).has(mediaType);
}

function startsWith(bytes: r<Uint8Array>, prefix: readonly number[], at = 0) {
  return prefix.every(
    (value: number, index: number) => bytes[at + index] === value,
  );
}

function ascii(text: string): number[] {
  return [...text].map((character: string) => character.charCodeAt(0));
}

/** The image type `bytes` start with, if any; media normalization checks an attachment with it first. */
export function imageTypeOf(bytes: r<Uint8Array>): ImageMediaType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a")))
    return "image/gif";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8))
    return "image/webp";
  return undefined;
}

// Media normalization (P2-11) checks attachments first, so a bad image here is a bug.
export function imageMessage(image: r<ImageInput>) {
  if (
    image.bytes.byteLength === 0 ||
    image.bytes.byteLength > IMAGE_MAX_BYTES ||
    imageTypeOf(image.bytes) !== image.mediaType
  )
    throw new AppError("llm_invalid_image", {});
  // Reading the caller's bytes in place avoids copying an image of up to 12 MiB.
  const bytes = image.bytes as wr.unsafe<typeof image.bytes>;
  const data = Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).toString("base64");
  return {
    role: "user",
    content: [
      {
        type: "input_image",
        image_url: `data:${image.mediaType};base64,${data}`,
        detail: "auto",
      },
    ],
  } as const;
}
