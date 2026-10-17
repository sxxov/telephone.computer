import { NATIVE_FILE_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { mediaLabel } from "./labels";

// What an attachment is called and typed when the phone hands it to the system
// (NU-08): Quick Look, the Android chooser and the share sheet look at the
// file's extension, and the phone's media cache keeps a file under a name
// with none.

/** The extension of each media type a chat app sends, as the system names it. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/3gpp": "3gp",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/wav": "wav",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/vcard": "vcf",
  "application/zip": "zip",
  "application/json": "json",
  "application/msword": "doc",
  "application/vnd.ms-excel": "xls",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
};

/** The Uniform Type Identifier iOS names each of the photo types by; any other is plain data. */
const TYPE_IDENTIFIERS: Readonly<Record<string, string>> = {
  jpg: "public.jpeg",
  png: "public.png",
  gif: "com.compuserve.gif",
  webp: "org.webmproject.webp",
  heic: "public.heic",
  heif: "public.heif",
  pdf: "com.adobe.pdf",
};
const PLAIN_DATA = "public.data";

/** A name's own extension: a short run of letters and digits after its last dot. */
const OWN_EXTENSION = /\.([A-Za-z0-9]{1,8})$/u;
/** The characters no file name may hold on one of the two platforms, and a leading run of dots. */
const UNSAFE_NAME = /[\\/:*?"<>|\u0000-\u001f]+/gu;
const LEADING_DOTS = /^\.+/u;

/** The extension a file keeps: the one its name has, else the one its media type has, else none. */
function extensionOf(name: string | null, mime: string | null): string | null {
  const own = name === null ? undefined : OWN_EXTENSION.exec(name)?.[1];
  if (own !== undefined) return own.toLowerCase();
  return mime === null ? null : (EXTENSIONS[mime] ?? null);
}

/**
 * The name a copy of an attachment goes under: the name the source gave
 * (without anything that is not a file name) or the kind of attachment, and
 * the extension the system needs to know what it is.
 */
export function copyName(
  file: r<{ name: string | null; kind: string | null; mime: string | null }>,
): string {
  const given = (file.name ?? "")
    .replace(UNSAFE_NAME, "_")
    .replace(LEADING_DOTS, "")
    .trim();
  const base = given === "" ? mediaLabel(file.kind) : given;
  const extension = extensionOf(base, file.mime);
  const named =
    extension === null || OWN_EXTENSION.test(base)
      ? base
      : `${base}.${extension}`;
  return named.slice(-NATIVE_FILE_NAME_MAX_LENGTH);
}

/** The Uniform Type Identifier of a copy, for the iOS share sheet. */
export function typeIdentifierOf(name: string): string {
  const extension = OWN_EXTENSION.exec(name)?.[1]?.toLowerCase();
  return (
    (extension === undefined ? undefined : TYPE_IDENTIFIERS[extension]) ??
    PLAIN_DATA
  );
}

/** Why a file is not opened, in words for the person. */
export function unopenableText(code: string): string {
  return code === "too_large"
    ? "This file is too large to open here."
    : "This file isn't available right now.";
}
