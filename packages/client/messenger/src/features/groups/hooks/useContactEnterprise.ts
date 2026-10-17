import * as Sentry from "@sentry/react-native";
import { Linking } from "react-native";
import { tellOutcome } from "../components/form/actions";
import { nativeActions } from "../components/form/native-actions";
import { contactEnterprise, enterpriseEmail } from "../contact";

/**
 * Enterprise's Contact us: a function that opens the mail app on the configured address, and tells the address
 * when it cannot. The setting is read by name so the bundler can embed it.
 */
export function useContactEnterprise(): () => void {
  return () =>
    contactEnterprise(
      Linking,
      enterpriseEmail(process.env.EXPO_PUBLIC_ENTERPRISE_CONTACT_EMAIL),
      (error: unknown) => Sentry.captureException(error),
      (message: string) => tellOutcome(nativeActions, "Contact us", message),
    );
}
