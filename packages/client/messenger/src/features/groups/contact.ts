/** The part of React Native's `Linking` that opens a link. */
interface MailLinking {
  readonly openURL: (url: string) => Promise<unknown>;
}

/**
 * Where Enterprise's Contact us writes to until the owner sets `EXPO_PUBLIC_ENTERPRISE_CONTACT_EMAIL`: a
 * placeholder, not a mailbox known to exist.
 */
const PLACEHOLDER_EMAIL = "enterprise@telephone.computer";

/** One address, with no spaces, commas or angle brackets: a setting that holds anything else is not used. */
const ADDRESS = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u;

/**
 * The address Contact us writes to, from the build's setting (an owner input, C134): the placeholder when the
 * setting is unset, blank or not one address, so the button always has somewhere to write.
 */
export function enterpriseEmail(configured: string | undefined): string {
  const text = configured?.trim() ?? "";
  return ADDRESS.test(text) ? text : PLACEHOLDER_EMAIL;
}

/** The mail link of Contact us: the address, and a subject that names the plan. */
function enterpriseMailto(email: string): string {
  return `mailto:${email}?subject=${encodeURIComponent("Enterprise plan")}`;
}

/** What the alert says when no mail app opened: the address, so the person can write from anywhere. */
function contactFailedText(email: string): string {
  return `Could not open your mail app. You can write to ${email}.`;
}

/**
 * Enterprise's Contact us (C134): opens the mail app on a message to `email`. A mail app that would not open
 * (none is set up) is reported, and `tell` says the address in words, because the person would otherwise be
 * left with nothing.
 */
export function contactEnterprise(
  linking: MailLinking,
  email: string,
  report: (error: unknown) => void,
  tell: (message: string) => void,
): void {
  linking.openURL(enterpriseMailto(email)).catch((error: unknown) => {
    report(error);
    tell(contactFailedText(email));
  });
}
