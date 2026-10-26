import { inviteMessage } from "../../invite-link";

/**
 * Opens the share sheet with the message that invites to a Space: the one
 * builder every share path sends, whether the token is an invite link's, the
 * code of an invitation just made, or one issued with the Space. The message
 * carries the link, which opens the app on a phone that has it.
 */
export function shareInvite(
  share: (message: string) => Promise<void>,
  spaceName: string,
  token: string,
): void {
  void share(inviteMessage(spaceName, token));
}
