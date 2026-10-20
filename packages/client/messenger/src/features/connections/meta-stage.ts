import type { MetaLoginStatus } from "@common/contracts/connector";
import { networkLabel } from "../../lib/network";
import { settled, type MetaLoginState, type MetaNetwork } from "./meta-login";

// What the Instagram and Messenger link screen shows (FTUE06, FTUE07), read
// from the sign-in the connector runs. The sign-in is the provider's own page
// in a window: the person signs in there, with whatever the provider asks for,
// and the screen only frames it.

/** The provider's page, as the connector asks for it. */
export type WebStep = Extract<
  MetaLoginStatus,
  { status: "web_login_required" }
>;

export type MetaStage =
  | { kind: "intro" }
  | { kind: "working" }
  | { kind: "web"; step: r<WebStep> }
  | { kind: "linked" }
  | { kind: "ended"; message: string }
  | { kind: "other" };

/** Why a sign-in stopped, in words; the connector's code never reaches the screen. */
function failureText(
  network: MetaNetwork,
  code: Extract<MetaLoginStatus, { status: "failed" }>["code"],
): string {
  const name = networkLabel(network);
  switch (code) {
    case "source_login_failed":
      return `${name} did not accept this sign-in. Try again.`;
    case "checkpoint":
      return `${name} wants you to check something in its own app or website first. Open it, follow what it asks, then try again.`;
    case "unsupported_auth_step":
      return `${name} asked for a step this app cannot do yet.`;
    case "rate_limited":
      return `${name} says there were too many attempts. Try again later.`;
    case "source_timeout":
      return "The sign-in took too long. Try again.";
    case "source_disconnected":
      return "The connection dropped. Try again.";
  }
}

function stageOfStatus(
  network: MetaNetwork,
  status: r<MetaLoginStatus>,
): MetaStage {
  switch (status.status) {
    case "starting":
    case "cancelling":
      return { kind: "working" };
    case "web_login_required":
      return { kind: "web", step: status };
    case "linked":
      return { kind: "linked" };
    case "cancelled":
      return { kind: "ended", message: "The sign-in was cancelled." };
    case "failed":
      return { kind: "ended", message: failureText(network, status.code) };
  }
}

/**
 * The stage of this network's screen. A sign-in for the other network that
 * has not ended holds the connector, so this screen waits for it; a sign-in
 * that ended for the other network is not this one's business.
 */
export function metaStage(
  login: r<MetaLoginState>,
  network: MetaNetwork,
): MetaStage {
  if (login.network !== network) {
    return login.network !== null && !settled(login.status)
      ? { kind: "other" }
      : { kind: "intro" };
  }
  if (login.status !== null) return stageOfStatus(network, login.status);
  if (login.busy) return { kind: "working" };
  return login.error === ""
    ? { kind: "intro" }
    : { kind: "ended", message: login.error };
}
