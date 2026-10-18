import * as Sentry from "@sentry/react-native";
import { useSyncExternalStore } from "react";
import { queryClient } from "../../api/query";
import {
  cancelWhatsAppPhoneLogin,
  nextWhatsAppPhoneLoginStep,
  openConnector,
  startWhatsAppPhoneLogin,
  submitWhatsAppPhoneNumber,
} from "../../connectors/runtime";
import { appPairingGuide, appPlatform } from "../../native/app";
import { reportStuck } from "../../stuck-report";
import { systemTimers } from "../../timers";
import { connectionKeys } from "./keys";
import { WhatsAppLogin } from "./whatsapp-login";

export const whatsAppLogin = new WhatsAppLogin(
  {
    open: () => openConnector("whatsapp"),
    start: startWhatsAppPhoneLogin,
    next: nextWhatsAppPhoneLoginStep,
    submitPhone: submitWhatsAppPhoneNumber,
    cancel: cancelWhatsAppPhoneLogin,
  },
  () =>
    void queryClient.invalidateQueries({ queryKey: connectionKeys.accounts }),
  (error: unknown) => Sentry.captureException(error),
  // The guide and the code outside the app while the person is in WhatsApp (M11, DR-04).
  {
    start: () => appPlatform.startPairingGuide({}),
    watch: appPairingGuide,
    show: appPlatform.showPairingCode,
    end: appPlatform.endPairingCode,
    openWhatsApp: () => appPlatform.openWhatsApp({}),
  },
  systemTimers,
  reportStuck,
);

export function useWhatsAppLogin() {
  return useSyncExternalStore(whatsAppLogin.subscribe, whatsAppLogin.getState);
}
