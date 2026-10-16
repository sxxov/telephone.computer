import type { LocalConnection } from "@common/contracts/connector";
import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import type { NativeBridge } from "../../native/read-model";

const networkNames: Record<LocalConnection["network"], string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook_messenger: "Messenger",
};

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

/**
 * One line of how a connection's history import stands (history-import.md):
 * found, fetched and processed, then the failed and unavailable, which are
 * not folded into "processed". An exhausted source is not proof that its
 * whole history was there, so the line says only what was found.
 */
export function coverageText(
  network: LocalConnection["network"],
  coverage: r<ReadImportCoverageResponse> | undefined,
): string {
  const name = networkNames[network];
  if (coverage === undefined) return `${name} history: checking`;
  if (coverage.discovered === 0) return `${name} history: nothing found yet`;
  const parts = [
    `${String(coverage.discovered)} found`,
    `${String(coverage.fetched)} fetched`,
    `${String(coverage.processed)} processed`,
  ];
  if (coverage.failed > 0) parts.push(`${String(coverage.failed)} failed`);
  if (coverage.unavailable > 0)
    parts.push(`${String(coverage.unavailable)} unavailable`);
  return `${name} history: ${parts.join(" · ")}`;
}
