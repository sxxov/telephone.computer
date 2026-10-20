import type { SourceNetwork } from "@common/contracts/source";
import { networkLabel } from "../../lib/network";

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

/** The two calls Open in app makes of the system's link opener (`Linking`). */
export type UrlLauncher = {
  canOpenURL(url: string): Promise<boolean>;
  openURL(url: string): Promise<unknown>;
};

/**
 * Opens a URL scheme when an installed app handles it: the system answers
 * `canOpenURL` for the schemes the app declares (`LSApplicationQueriesSchemes`
 * on iOS, `<queries>` on Android 11 and later), and an app that is not there is
 * false. A failure to open an app that is there is an error, not "not installed".
 */
export async function openIfInstalled(
  launcher: r<UrlLauncher>,
  url: string,
): Promise<boolean> {
  if (!(await launcher.canOpenURL(url))) return false;
  await launcher.openURL(url);
  return true;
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

/** What a screen reader is told when the app did not open: the failures of `openStatusText`, not its wait. */
export function openFailureText(
  network: SourceNetwork,
  state: r<OpenState>,
): string | null {
  return state.status === "pending" ? null : openStatusText(network, state);
}
