import type { SourceNetwork } from "@common/contracts/source";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { networkLabel } from "../../lib/network";
import { linkingAvailable } from "./meta-availability";

// The "Link Your Chat Apps" list (FTUE04): one row per app, in the design's
// order, with how the person links it and whether it is linked.

/** The apps in the order the screen lists them. */
const ORDER: readonly SourceNetwork[] = [
  "whatsapp",
  "instagram",
  "facebook_messenger",
];

/** The apps that have a linked account on this phone. */
export function linkedNetworks(
  accounts: readonly r<LinkedLocalAccount>[],
): ReadonlySet<SourceNetwork> {
  return new Set(
    accounts.map(
      (account: r<LinkedLocalAccount>) => account.connection.network,
    ),
  );
}

/** How each app is linked, under its name. */
const METHODS: Record<SourceNetwork, string> = {
  whatsapp: "Phone number and a pairing code",
  instagram: "Sign in with Instagram",
  facebook_messenger: "Sign in with Facebook",
};

export type AppRow = {
  network: SourceNetwork;
  name: string;
  detail: string;
  state: "available" | "linked" | "unavailable";
};

/** The route that links each app. */
export const LINK_ROUTES: Record<SourceNetwork, string> = {
  whatsapp: "/onboarding/whatsapp",
  instagram: "/onboarding/instagram",
  facebook_messenger: "/onboarding/messenger",
};

/**
 * The three apps' rows, given which networks have an account linked on this
 * phone. `messengerLinking` overrides the Messenger gate, for the tests of the
 * path behind it.
 */
export function appRows(
  linked: ReadonlySet<SourceNetwork>,
  messengerLinking?: boolean,
): AppRow[] {
  return ORDER.map((network: SourceNetwork): AppRow => {
    const state = linked.has(network)
      ? "linked"
      : linkingAvailable(network, messengerLinking)
        ? "available"
        : "unavailable";
    return {
      network,
      name: networkLabel(network),
      // How the app links, whatever its state: the row's end says whether it is linked or unavailable (AD0-114).
      detail: METHODS[network],
      state,
    };
  });
}

/**
 * The screen's one button. In the first run it stays off until an app is
 * linked, and then goes on to the import; opened later from Settings it only
 * closes the screen.
 */
export function linkAppsAction(
  linkedCount: number,
  firstRun: boolean,
): { label: string; enabled: boolean } {
  if (!firstRun) return { label: "Done", enabled: true };
  return linkedCount > 0
    ? { label: "Continue", enabled: true }
    : { label: "Link an app to continue", enabled: false };
}
