import {
  errorCodes,
  isErrorWithCode,
  viewDocument,
} from "@react-native-documents/viewer";
import { Directory, File, Paths } from "expo-file-system";
import { shareAsync } from "expo-sharing";
import { typeIdentifierOf } from "./attachment";

// An attachment handed to the system (NU-08): Quick Look on iOS, the system
// chooser on Android, and the share sheet. Both take a file the system can
// read by its name and extension, which the phone's protected attachment cache
// is not: it is outside the folders Android's file provider can hand out, and
// its files have no extension. So the file is copied into the app's own cache
// folder under a proper name, and the copy is handed over. It never leaves the
// phone, nothing about it is logged, and only one copy exists at a time: the
// next one replaces the last, and a share removes its copy when it ends.

/** The cache folder the copies are made in. */
const STAGING = "attachment-copies";

/** What a file the system is handed is: where the phone keeps it, what to call it, and its media type. */
export type SystemFile = {
  /** The file in the attachment cache (a `file:///` URI, from the media read). */
  readonly uri: string;
  /** The name for the copy, with its extension (`copyName`). */
  readonly name: string;
  readonly mime: string | null;
};

/** How handing a file over ended: shown, or the system has nothing that opens this kind of file. */
export type HandOver = "shown" | "unsupported";

function stagingFolder(): Directory {
  return new Directory(Paths.cache, STAGING);
}

/** Removes the copy the system was last handed. */
function clearCopies(): void {
  const folder = stagingFolder();
  if (folder.exists) folder.delete();
}

/** Copies a file into the staging folder under its name, after removing the last copy; returns the copy's URI. */
async function copyForSystem(file: r<SystemFile>): Promise<string> {
  clearCopies();
  const folder = stagingFolder();
  folder.create({ intermediates: true, idempotent: true });
  const copy = new File(folder, file.name);
  await new File(file.uri).copy(copy);
  return copy.uri;
}

/**
 * Opens a file in the system's own viewer: Quick Look on iOS (which previews
 * documents, pictures, audio and video), and Android's chooser of the apps
 * that open this type. `unsupported` when there is no app or preview for it.
 */
export async function openFile(file: r<SystemFile>): Promise<HandOver> {
  const uri = await copyForSystem(file);
  try {
    await viewDocument({
      uri,
      ...(file.mime === null ? {} : { mimeType: file.mime }),
      headerTitle: file.name,
    });
    return "shown";
  } catch (error: unknown) {
    if (
      isErrorWithCode(error) &&
      error.code === errorCodes.UNABLE_TO_OPEN_FILE_TYPE
    )
      return "unsupported";
    throw error;
  }
}

/** Shares a file with the system's share sheet (the chooser on Android); the copy is removed when the sheet closes. */
export async function shareFile(file: r<SystemFile>): Promise<void> {
  const uri = await copyForSystem(file);
  try {
    await shareAsync(uri, {
      ...(file.mime === null ? {} : { mimeType: file.mime }),
      UTI: typeIdentifierOf(file.name),
    });
  } finally {
    clearCopies();
  }
}
