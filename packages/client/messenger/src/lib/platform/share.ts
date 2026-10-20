import { Share } from "react-native";
import { shareAsync } from "expo-sharing";

/** Hands a text to the system's share sheet. */
export async function shareText(message: string): Promise<void> {
  await Share.share({ message });
}

/** What the share sheet needs to know of a file: its type, as a MIME type and as an Apple type identifier. */
type SharedFile = { readonly mimeType?: string; readonly uti?: string };

/** Shares a file the app can read with the system's share sheet (the chooser on Android). */
export async function shareFile(
  uri: string,
  file: r<SharedFile> = {},
): Promise<void> {
  await shareAsync(uri, {
    ...(file.mimeType === undefined ? {} : { mimeType: file.mimeType }),
    ...(file.uti === undefined ? {} : { UTI: file.uti }),
  });
}
