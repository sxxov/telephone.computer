import { useSyncExternalStore } from "react";
import { queryClient } from "../../api/query";
import {
  cancelMetaLogin,
  openConnector,
  readMetaLoginStep,
  startMetaLogin,
  submitMetaLoginStep,
} from "../../connectors/runtime";
import { META_STEP_REREAD_MS } from "../../limits";
import { connectionKeys } from "./api";
import { MetaLogin, type MetaNetwork } from "./meta-login";

// The hand-written native Meta login methods; M3 moves them to the generated
// bridge with a step-change event, and nextRead goes away with them.
export const metaLogin = new MetaLogin(
  {
    open: (network: MetaNetwork) => openConnector(network),
    start: startMetaLogin,
    read: readMetaLoginStep,
    submit: submitMetaLoginStep,
    cancel: cancelMetaLogin,
    nextRead: () =>
      new Promise<void>((resolve: () => void) => {
        setTimeout(resolve, META_STEP_REREAD_MS);
      }),
  },
  () =>
    void queryClient.invalidateQueries({ queryKey: connectionKeys.accounts }),
);

export function useMetaLogin() {
  return useSyncExternalStore(metaLogin.subscribe, metaLogin.getState);
}
