import { ENTERPRISE_CONTACT_EMAIL } from "../../limits";
import { enterpriseMailto } from "./plans";

/** The part of React Native's `Linking` that opens a link. */
interface MailLinking {
  readonly openURL: (url: string) => Promise<unknown>;
}

/** What the alert says when no mail app opened: the address, so the person can write from anywhere. */
const CONTACT_FAILED_TEXT = `Could not open your mail app. You can write to ${ENTERPRISE_CONTACT_EMAIL}.`;

/**
 * Enterprise's Contact us (C134): opens the mail app on a message to the configured address. A mail app that
 * would not open (none is set up) is reported, and `tell` says the address in words, because the person
 * would otherwise be left with nothing.
 */
export function contactEnterprise(
  linking: MailLinking,
  report: (error: unknown) => void,
  tell: (message: string) => void,
): void {
  linking.openURL(enterpriseMailto()).catch((error: unknown) => {
    report(error);
    tell(CONTACT_FAILED_TEXT);
  });
}
