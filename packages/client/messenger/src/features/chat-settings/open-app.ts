import type { SourceNetwork } from "@common/contracts/source";
import { networkLabel } from "../chats/format";

/**
 * How this phone opens each source app, and nothing deeper. A chat has no
 * documented link into WhatsApp, Instagram or Messenger, so Open in app opens
 * the app on its own screen, the way its own launch scheme does.
 */
export type SourceOpeners = {
  /** WhatsApp's launch intent (Android) or `whatsapp://` scheme (iOS), through the connector module. */
  whatsapp(): Promise<boolean>;
  /** Opens a URL scheme; false when no installed app handles it. */
  url(url: string): Promise<boolean>;
};

/** The launch scheme of an app that has no connector call: it opens the app and nothing inside it. */
function launchUrl(network: Exclude<SourceNetwork, "whatsapp">): string {
  return network === "instagram" ? "instagram://app" : "fb-messenger://";
}

/** Opens the source app of a chat; false when the app is not installed. */
export function openSourceApp(
  network: SourceNetwork,
  openers: r<SourceOpeners>,
): Promise<boolean> {
  return network === "whatsapp"
    ? openers.whatsapp()
    : openers.url(launchUrl(network));
}

/**
 * React Native rejects `Linking.openURL` with "Unable to open URL" (iOS) or
 * "Could not open URL" (Android) when no app handles the scheme. That is the
 * answer, "not installed"; any other failure is not.
 */
export function isNoHandler(error: unknown): boolean {
  return (
    error instanceof Error &&
    /(?:unable to|could not) open url/iu.test(error.message)
  );
}

/** The state of an open as the action row reads it. */
export type OpenState = {
  readonly status: "idle" | "pending" | "success" | "error";
  readonly data: boolean | undefined;
};

/** The line under the actions while the app opens, or when it could not: null when there is nothing to say. */
export function openStatusText(
  network: SourceNetwork,
  state: r<OpenState>,
): string | null {
  const name = networkLabel(network);
  if (state.status === "pending") return `Opening ${name}…`;
  if (state.status === "error") return `Couldn't open ${name}.`;
  if (state.status === "success" && state.data === false)
    return `Couldn't open ${name}. Is it installed on this phone?`;
  return null;
}
