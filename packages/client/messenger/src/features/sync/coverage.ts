import type { LocalConnection } from "@common/contracts/connector";
import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import type { NativeBridge } from "../../native/read-model";

/** One connection's import coverage, read through the generated bridge. */
export function readImportCoverage(
  bridge: Pick<NativeBridge, "readImportCoverage">,
  connection: r<LocalConnection>,
): Promise<ReadImportCoverageResponse> {
  return bridge.readImportCoverage({
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
  });
}
