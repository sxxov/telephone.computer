import * as Sentry from "@sentry/react-native";
import { Linking } from "react-native";
import { tellOutcome } from "../components/form/actions";
import { nativeActions } from "../components/form/native-actions";
import { contactEnterprise } from "../contact";

/** Enterprise's Contact us: a function that opens the mail app, and tells the address when it cannot. */
export function useContactEnterprise(): () => void {
  return () =>
    contactEnterprise(
      Linking,
      (error: unknown) => Sentry.captureException(error),
      (message: string) => tellOutcome(nativeActions, "Contact us", message),
    );
}
