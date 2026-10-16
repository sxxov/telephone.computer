import type { MetaLoginStatus } from "@common/contracts/connector";
import { NETWORKS } from "../../ui/networks";
import { settled, type MetaLoginState, type MetaNetwork } from "./meta-login";

// What the Instagram and Messenger link screen shows (FTUE06, FTUE07), read
// from the sign-in the connector runs. The screen draws the connector's own
// steps: the person types what each step asks for, and the source's answer
// moves the sign-in on.

export type InputStep = Extract<MetaLoginStatus, { status: "input_required" }>;

export type MetaStage =
  | { kind: "intro" }
  | { kind: "working" }
  | { kind: "step"; step: r<InputStep> }
  | { kind: "linked" }
  | { kind: "ended"; message: string }
  | { kind: "other" };

/** Why a sign-in stopped, in words; the connector's code never reaches the screen. */
function failureText(
  network: MetaNetwork,
  code: Extract<MetaLoginStatus, { status: "failed" }>["code"],
): string {
  const name = NETWORKS[network].label;
  switch (code) {
    case "source_login_failed":
      return `${name} did not accept this sign-in. Check what you typed and try again.`;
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
    case "waiting_for_approval":
    case "cancelling":
      return { kind: "working" };
    case "input_required":
      return { kind: "step", step: status };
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
