import { ATTACHMENT_COPIES_FOLDER } from "@common/contracts/native/attachment";
import { Directory, File, Paths } from "expo-file-system";
import { appPlatform } from "../../native/app";
import { shareFile as shareWithSystem } from "../../lib/platform/share";
import { typeIdentifierOf } from "./attachment";

// An attachment handed to the system (NU-08): Quick Look on iOS, the system
// chooser on Android, and the share sheet. They take a file the system can read
// by its name and extension, which the phone's protected attachment cache is
// not: it is outside the folders Android's file provider can hand out, and its
// files have no extension. So the file is copied into one folder of the app's
// cache under a proper name, and the copy is handed over (openFile and
// clearAttachmentCopies are platform calls: Swift and Kotlin present and
// serve the copy, and own the folder). It never leaves the phone, nothing about
// it is logged, and only one copy exists at a time: the next replaces the last,
// a share removes its copy when it ends, and the native side removes any left
// when the app starts and when the media cache is cleared.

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

/** Removes the copies the system was last handed (the folder is the native side's to remove). */
export async function clearCopies(): Promise<void> {
  await appPlatform.clearAttachmentCopies({});
}

/** Copies a file into the copies folder under its name, after removing the last copy; returns the copy's URI. */
async function copyForSystem(file: r<SystemFile>): Promise<string> {
  await clearCopies();
  const folder = new Directory(Paths.cache, ATTACHMENT_COPIES_FOLDER);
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
  const { outcome } = await appPlatform.openFile({
    uri,
    name: file.name,
    mime: file.mime,
  });
  return outcome;
}

/** Shares a file with the system's share sheet (the chooser on Android); the copy is removed when the sheet closes. */
export async function shareFile(file: r<SystemFile>): Promise<void> {
  const uri = await copyForSystem(file);
  try {
    await shareWithSystem(uri, {
      ...(file.mime === null ? {} : { mimeType: file.mime }),
      uti: typeIdentifierOf(file.name),
    });
  } finally {
    await clearCopies();
  }
}
