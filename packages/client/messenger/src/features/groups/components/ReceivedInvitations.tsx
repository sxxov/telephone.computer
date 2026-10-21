import type { ReadyAccount } from "../api";
import { useInvitationQuestions } from "../hooks/useInvitationQuestions";

/**
 * The invites waiting for the address this person signed in with (C137),
 * asked one at a time in the app's dialog (`useInvitationQuestions`). It
 * draws nothing else.
 */
export function ReceivedInvitations(props: r<{ account: ReadyAccount }>) {
  useInvitationQuestions(props.account);
  return null;
}
