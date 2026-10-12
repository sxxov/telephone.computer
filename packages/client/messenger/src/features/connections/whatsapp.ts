import { useSyncExternalStore } from "react";
import { queryClient } from "../../api/query";
import {
  cancelWhatsAppPhoneLogin,
  nextWhatsAppPhoneLoginStep,
  openConnector,
  startWhatsAppPhoneLogin,
  submitWhatsAppPhoneNumber,
} from "../../connectors/runtime";
import { connectionKeys } from "./api";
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
);

export function useWhatsAppLogin() {
  return useSyncExternalStore(whatsAppLogin.subscribe, whatsAppLogin.getState);
}
