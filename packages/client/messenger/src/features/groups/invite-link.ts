// The app's URL scheme (`scheme` in app.config.ts): a Space invite link opens the app on a phone that has it.
const SCHEME = "telephone-computer";

const LINK = new RegExp(
  `${SCHEME}://join/([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])`,
);

/** The link that carries a Space invite token. */
function inviteLinkUrl(token: string): string {
  return `${SCHEME}://join/${token}`;
}

/** What the share sheet sends: a line saying who invites to what, and the link. */
export function inviteMessage(spaceName: string, token: string): string {
  return `Join “${spaceName}” on telephone.computer: ${inviteLinkUrl(token)}`;
}

/**
 * The token in what a person pasted: an invite link, or a message that holds
 * one, or an invitation code as it is. The server decides whether it is good.
 */
export function inviteToken(pasted: string): string {
  return LINK.exec(pasted)?.[1] ?? pasted.trim();
}
