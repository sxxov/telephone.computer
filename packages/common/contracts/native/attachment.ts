import { type } from "arktype";
import { NATIVE_FILE_NAME_MAX_LENGTH } from "../limits";

// Platform calls that hand an attachment to the system's own viewer (NU-08):
// Swift presents Quick Look and Kotlin starts the system chooser, with no
// connector open, so they name no connection. Both take a copy of the file in
// the app's cache folder `attachment-copies`, never the protected attachment
// cache itself, and both refuse a file outside that folder.

/** A file URI in the app's cache is far shorter than this. */
const COPY_URI_MAX_LENGTH = 4096;

/** The folder of the app's cache that the copies are made in, under the platform's cache directory. */
export const ATTACHMENT_COPIES_FOLDER = "attachment-copies";

/**
 * The copy to open: its `file:///` URI inside the copies folder, the name it
 * is shown under (Quick Look's title; the chooser's), and its media type,
 * which Android's chooser needs to find the apps that open it (`null` when the
 * connector did not say).
 */
export const OpenFileRequest = type({
  "+": "reject",
  uri: type("string")
    .matching(/^file:\/\/\//)
    .atMostLength(COPY_URI_MAX_LENGTH),
  name: type("string > 0").atMostLength(NATIVE_FILE_NAME_MAX_LENGTH),
  mime: type(/^[a-z]{1,32}\/[a-z0-9][a-z0-9.+-]{0,95}$/).or("null"),
});
export type OpenFileRequest = typeof OpenFileRequest.infer;

/** `shown` when the system's viewer opened; `unsupported` when nothing on the phone previews or opens this kind of file. */
export const OpenFileResponse = type({ outcome: "'shown' | 'unsupported'" });
export type OpenFileResponse = typeof OpenFileResponse.infer;

/** Whether the folder of copies was removed (a missing folder is already clear). */
export const ClearAttachmentCopiesResponse = type({ cleared: "boolean" });
export type ClearAttachmentCopiesResponse =
  typeof ClearAttachmentCopiesResponse.infer;
