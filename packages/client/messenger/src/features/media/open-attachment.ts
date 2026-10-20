import * as Sentry from "@sentry/react-native";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { Alert } from "react-native";
import { copyName, unopenableText } from "./attachment";
import { openFile, shareFile, type SystemFile } from "./device-file";
import type { MediaState } from "./labels";
import { SOMETHING_WENT_WRONG } from "../../lib/copy";

// What happens when the person asks to open or share an attachment (NU-08):
// the file is handed to the system (device-file.ts), and when it cannot be,
// they are told. A failure's report carries only the error's type, since the
// Sentry options drop its message, which could name the file.

type Ready = Extract<MediaState, { kind: "ready" }>;
type Attachment = r<Pick<TimelineEvent, "mediaName" | "mediaKind">>;

function systemFile(ready: r<Ready>, attachment: Attachment): SystemFile {
  return {
    uri: ready.uri,
    mime: ready.mime,
    name: copyName({
      name: attachment.mediaName,
      kind: attachment.mediaKind,
      mime: ready.mime,
    }),
  };
}

function failed(error: unknown, what: string): void {
  Sentry.captureException(error);
  Alert.alert(`Couldn't ${what}`, SOMETHING_WENT_WRONG);
}

/** Opens an attachment's file in the system's viewer; a file that is not available says why. */
export async function presentAttachment(
  state: r<Exclude<MediaState, { kind: "waiting" }>>,
  attachment: Attachment,
): Promise<void> {
  if (state.kind === "unavailable") {
    Alert.alert("Can't open this file", unopenableText(state.code));
    return;
  }
  try {
    if ((await openFile(systemFile(state, attachment))) === "unsupported")
      Alert.alert("Can't open this file", "No app on this phone can open it.");
  } catch (error: unknown) {
    failed(error, "open the file");
  }
}

/** Shares an attachment's file with the system's share sheet. */
export async function shareAttachment(
  ready: r<Ready>,
  attachment: Attachment,
): Promise<void> {
  try {
    await shareFile(systemFile(ready, attachment));
  } catch (error: unknown) {
    failed(error, "share the photo");
  }
}
