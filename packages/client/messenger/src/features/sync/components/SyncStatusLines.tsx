import type { LocalConnection } from "@common/contracts/connector";
import type {
  ReadImportCoverageResponse,
  ReadSyncStatusResponse,
} from "@common/contracts/native/sync";
import type { UseQueryResult } from "@tanstack/react-query";
import { Fragment } from "react";
import { Status } from "../../account/components/Form";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import { useImportCoverage, useSyncStatuses } from "../api";
import { coverageText } from "../coverage";
import { syncStatusText, syncedConnections } from "../status";

/** How each linked connection's uploads and history import stand, one line each. */
export function SyncStatusLines(
  props: r<{ accounts: readonly LinkedLocalAccount[] }>,
) {
  const connections = syncedConnections(props.accounts);
  const statuses = useSyncStatuses(connections);
  const coverages = useImportCoverage(connections);
  return (
    <>
      {connections.map((connection: r<LocalConnection>, index: number) => {
        const status: r<UseQueryResult<ReadSyncStatusResponse>> | undefined =
          statuses[index];
        const coverage:
          r<UseQueryResult<ReadImportCoverageResponse>> | undefined =
          coverages[index];
        return (
          <Fragment key={connection.network}>
            <Status text={syncStatusText(connection.network, status?.data)} />
            <Status text={coverageText(connection.network, coverage?.data)} />
          </Fragment>
        );
      })}
    </>
  );
}
