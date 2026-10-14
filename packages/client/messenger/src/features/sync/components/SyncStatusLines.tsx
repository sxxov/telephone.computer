import type { LocalConnection } from "@common/contracts/connector";
import type { ReadSyncStatusResponse } from "@common/contracts/native/sync";
import type { UseQueryResult } from "@tanstack/react-query";
import { Status } from "../../account/components/Form";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import { useSyncStatuses } from "../api";
import { syncStatusText, syncedConnections } from "../status";

/** How each linked connection's uploads stand, one line each. */
export function SyncStatusLines(
  props: r<{ accounts: readonly LinkedLocalAccount[] }>,
) {
  const connections = syncedConnections(props.accounts);
  const statuses = useSyncStatuses(connections);
  return (
    <>
      {connections.map((connection: r<LocalConnection>, index: number) => {
        const status: r<UseQueryResult<ReadSyncStatusResponse>> | undefined =
          statuses[index];
        return (
          <Status
            key={connection.network}
            text={syncStatusText(connection.network, status?.data)}
          />
        );
      })}
    </>
  );
}
