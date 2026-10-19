import type { InviteEmailFacts } from "@server/common/control-db/queries/group-invite-emails";
import type { EmailMessage } from "../adapters/email";
import { INVITE_EMAIL_APP_URL } from "../limits";

/** Text made safe to put inside HTML. */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * The invite email (C137; the owner's answer of 2026-10-19): plain and short, with who invited, the Space and the
 * link that opens the app, where the invite waits for the person once they sign in with this address. A text part
 * and a minimal HTML part with the same words.
 */
export function inviteEmail(facts: r<InviteEmailFacts>): EmailMessage {
  const who = facts.inviterName ?? "Someone";
  const subject = `${who} invited you to “${facts.spaceName}” on telephone.computer`;
  const lines = [
    `${who} invited you to join “${facts.spaceName}”, a Space on telephone.computer.`,
    "Open telephone.computer and sign in with this email address to accept or decline the invite.",
  ];
  const text = `${lines.join("\n\n")}\n\n${INVITE_EMAIL_APP_URL}\n`;
  const html = `<p>${escapeHtml(lines[0]!)}</p><p>${escapeHtml(lines[1]!)}</p><p><a href="${INVITE_EMAIL_APP_URL}">Open the invite</a></p>`;
  return { to: facts.email, subject, text, html };
}

/** The provider's idempotency key of one round of an invite's email: a retry of it is sent once. */
export function inviteEmailKey(invitationId: string, sentAt: number): string {
  return `invite-email:${invitationId}:${String(sentAt)}`;
}
