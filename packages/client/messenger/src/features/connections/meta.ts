import type {
  LocalConnection,
  MetaLoginSubmission,
} from "@common/contracts/connector";
import { useSyncExternalStore } from "react";
import { ConnectorRuntime } from "../../../modules/connector-runtime";
import { queryClient } from "../../api/query";
import { openConnector } from "../../connectors/runtime";
import { appReadModel } from "../../native/app";
import { subscribeMetaLoginStep } from "../../native/bridge";
import { connectionKeys } from "./keys";
import { MetaLogin, type MetaNetwork } from "./meta-login";
import { attemptRequest, createStepWaits, statusOf } from "./meta-steps";

const bridge = appReadModel.bridge;
const steps = createStepWaits();
subscribeMetaLoginStep(ConnectorRuntime, (change) =>
  steps.changed(change.attemptId),
);

/** Instagram and Messenger sign-in through the generated bridge. */
export const metaLogin = new MetaLogin(
  {
    open: (network: MetaNetwork) => openConnector(network),
    start: async (connection: r<LocalConnection>) =>
      statusOf(
        await bridge.startMetaLogin({
          network: connection.network,
          connectionId: connection.connectionId,
          generation: connection.generation,
        }),
      ),
    read: async (connection: r<LocalConnection>, attemptId: string) =>
      statusOf(
        await bridge.readMetaLoginStep(attemptRequest(connection, attemptId)),
      ),
    submit: async (
      connection: r<LocalConnection>,
      submission: r<MetaLoginSubmission>,
    ) => {
      await bridge.submitMetaLoginStep({
        ...attemptRequest(connection, submission.attemptId),
        stepToken: submission.stepToken,
        fields: submission.fields.map(
          (entry: r<{ id: string; value: string }>) => ({
            id: entry.id,
            value: entry.value,
          }),
        ),
      });
    },
    cancel: async (connection: r<LocalConnection>, attemptId: string) =>
      statusOf(
        await bridge.cancelMetaLogin(attemptRequest(connection, attemptId)),
      ),
    stepChanged: steps.stepChanged,
  },
  () =>
    void queryClient.invalidateQueries({ queryKey: connectionKeys.accounts }),
);

export function useMetaLogin() {
  return useSyncExternalStore(metaLogin.subscribe, metaLogin.getState);
}
