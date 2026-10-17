import type { LocalConnection } from "@common/contracts/connector";
import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { useReadModel } from "../../native/context";
import { useLinkedAccounts } from "../connections/api";
import type { GroupItem } from "../groups/requests";
import { importCoverageKey, readImportCoverage } from "./coverage";
import {
  allSetMemoryProgress,
  spaceMemoryProgress,
  type MemoryProgress,
} from "./memory-progress";
import { phoneImports, type PhoneImports } from "./phone-import";
import { useSetupStatus } from "./setup";
import { syncedConnections } from "./status";

// The hooks behind the first run's Importing Chats screen (NU-12), FTUE11
// (NU-12) and the Space screen (NU-11). The models are plain functions in
// phone-import.ts and memory-progress.ts; these only read their inputs.

/**
 * The import onto the phone of each linked chat app, with the screen's copy:
 * the counts, the phase and, past the budget, why it is stuck and the fix. It
 * reads the setup checklist and never waits on a Space or the server.
 */
export function usePhoneImports(): PhoneImports {
  const status = useSetupStatus();
  return useMemo(() => phoneImports(status), [status]);
}

/**
 * Each synced connection's import coverage, none until it answers. The key is
 * the one a sync status hint invalidates (`useSyncStatusChanges`), so the
 * counts are read again whenever a connection moves.
 */
function useCoverages(): readonly (
  r<ReadImportCoverageResponse> | undefined
)[] {
  const { bridge } = useReadModel();
  const { accounts } = useLinkedAccounts();
  const connections = useMemo(() => syncedConnections(accounts), [accounts]);
  const reads = useQueries({
    queries: connections.map((connection: r<LocalConnection>) => ({
      queryKey: importCoverageKey(connection),
      queryFn: () => readImportCoverage(bridge, connection),
    })),
  });
  return reads.map((read) => read.data);
}

/**
 * Messages read of messages found for a Space, for its screen's line under
 * the status line. Null while the Space is not active (nothing is read).
 */
export function useSpaceMemoryProgress(
  status: GroupItem["status"],
): MemoryProgress | null {
  return spaceMemoryProgress(status, useCoverages());
}

/** FTUE11's reading progress; null unless a Space was created. */
export function useAllSetMemoryProgress(): MemoryProgress | null {
  const { facts } = useSetupStatus();
  return allSetMemoryProgress(facts, useCoverages());
}
