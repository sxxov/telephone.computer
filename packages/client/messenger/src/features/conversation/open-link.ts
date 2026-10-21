import * as Sentry from "@sentry/react-native";
import { Linking, Platform } from "react-native";
import { dialogs } from "../../ui/overlays/dialogs";
import { hrefOf, type LinkTarget } from "./message-links";

/** What the person is told when nothing on the phone can open a kind of link. */
const NOTHING_OPENS: Readonly<Record<LinkTarget["kind"], string>> = {
  url: "No app on this phone can open this link.",
  email: "No email app is set up on this phone.",
  phone: "This phone can't make calls.",
  date: "No calendar app is on this phone.",
};

/**
 * Opens a link in the system's own handler: the browser, Mail, Phone or
 * Calendar. When none can, the person is told and the failure is reported; the
 * link is the message's text, so only the error's type reaches the report (the
 * Sentry options drop an error's message).
 */
function openLink(
  target: r<LinkTarget>,
  platform: "ios" | "android",
): Promise<void> {
  return Linking.openURL(hrefOf(target, platform)).then(
    () => undefined,
    (error: unknown) => {
      Sentry.captureException(error);
      // Said by the app's dialog; it is for the person to read, so nothing waits for it.
      void dialogs.tell({
        title: "Can't open this",
        message: NOTHING_OPENS[target.kind],
      });
    },
  );
}

/** Opens a link of a message's words on the platform the app runs on (`openLink`). */
export function openMessageLink(target: r<LinkTarget>): Promise<void> {
  return openLink(target, Platform.OS === "ios" ? "ios" : "android");
}
