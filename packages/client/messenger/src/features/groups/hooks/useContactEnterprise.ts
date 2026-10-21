import * as Sentry from "@sentry/react-native";
import { Linking } from "react-native";
import { dialogs } from "../../../ui/overlays/dialogs";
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
      (message: string) => {
        void dialogs.tell({ title: "Contact us", message });
      },
    );
}
