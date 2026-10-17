import type { LocalConnection } from "@common/contracts/connector";
import type {
  ReadImportCoverageResponse,
  SyncStatusChange,
} from "@common/contracts/native/sync";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { useEffect, useMemo } from "react";
import { AppState, Platform } from "react-native";
import { ConnectorRuntime } from "../../../modules/connector-runtime";
import { appApi } from "../../api/app";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { getInstallationId } from "../../data/installation";
import { appPlatform } from "../../native/app";
import { subscribeSyncStatusChange } from "../../native/bridge";
import { useLinkedAccounts } from "../connections/api";
import type { GroupItem } from "../groups/requests";
import { invalidateRememberRequests } from "../memories/remember";
import { invalidateJobStreams } from "../suggestions/api";
import { useReadModel } from "../../native/context";
import type { ReadConnection } from "../../native/read-model";
import { scheduleBackgroundSync } from "./background";
import { importCoverageKey, readImportCoverage } from "./coverage";
import {
  importOverall,
  importRow,
  type ImportOverall,
  type ImportRow,
} from "./import-progress";
import {
  allSetMemoryProgress,
  spaceMemoryProgress,
  type MemoryProgress,
} from "./memory-progress";
import { phoneImports, type PhoneImports } from "./phone-import";
import { resumeOnForeground, resumeSync, selectionHints } from "./resume";
import { runSync } from "./start";
import { useSetupStatus } from "./setup";
import { setupReports } from "./setup-reports";
import { syncedConnections } from "./status";

const syncKeys = {
  status: (connection: r<ReadConnection>) =>
    [
      "sync",
      connection.network,
      connection.connectionId,
      connection.generation,
    ] as const,
};

/**
 * Keeps the Go sync service running for every open connector while an account
 * is signed in, linked or not (the service keeps the setup checklist, C131),
 * and stops it on sign-out. The service does the uploading; the app only
 * starts it (target §10, after the installation id exists, which Go reads from
 * the keychain) and tells it when a selection change on this phone settles.
 * The facts the app owns are reported to the same connections.
 */
export function useDeviceSync(
  connections: readonly r<LocalConnection>[],
  accounts: readonly r<LinkedLocalAccount>[],
  userId: string | null,
): void {
  const { bridge } = useReadModel();
  useEffect(
    () =>
      setupReports.attach(bridge, connections, (error: unknown) =>
        Sentry.captureException(error),
      ),
    [bridge, connections],
  );
  useEffect(() => {
    if (userId === null) setupReports.clear();
  }, [userId]);
  useEffect(
    () =>
      selectionHints.subscribe(() => {
        void resumeSync(bridge, connections, (error: unknown) =>
          Sentry.captureException(error),
        );
      }),
    [bridge, connections],
  );
  // The checklist runs again at start and on each return to the foreground.
  useEffect(
    () =>
      resumeOnForeground(AppState, bridge, connections, (error: unknown) =>
        Sentry.captureException(error),
      ),
    [bridge, connections],
  );
  // Work left when the app goes to the background drains in a background job (Android, M4b).
  useEffect(() => {
    if (Platform.OS !== "android" || userId === null) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "background") return;
      void scheduleBackgroundSync(appPlatform, connections, (error: unknown) =>
        Sentry.captureException(error),
      );
    });
    return () => subscription.remove();
  }, [connections, userId]);
  useEffect(() => {
    if (appApi === null) return;
    const abort = new AbortController();
    void runSync(
      {
        runtime: ConnectorRuntime,
        installationId: getInstallationId,
        origin: appApi.origin,
        appVersion: Constants.expoConfig?.version ?? "0.0.0",
        report: (error: unknown) => Sentry.captureException(error),
      },
      connections,
      userId !== null,
      abort.signal,
    );
    return () => abort.abort();
    // A newly linked account starts the service again: a no-op while it runs, a nudge to look at the account.
  }, [connections, accounts, userId]);
}

/** Native sync status hints refresh the status and the job streams they name. */
export function useSyncStatusChanges(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const subscription = subscribeSyncStatusChange(
      ConnectorRuntime,
      (change: r<SyncStatusChange>) => {
        void queryClient.invalidateQueries({
          queryKey: syncKeys.status(change),
        });
        void queryClient.invalidateQueries({
          queryKey: importCoverageKey(change),
        });
        void invalidateJobStreams(queryClient, change);
        void invalidateRememberRequests(queryClient);
      },
    );
    return () => subscription.remove();
  }, [queryClient]);
}

/** Each connection's history import coverage (M10), read again when its sync status changes. */
function useImportCoverage(connections: readonly r<LocalConnection>[]) {
  const { bridge } = useReadModel();
  return useQueries({
    queries: connections.map((connection: r<LocalConnection>) => ({
      queryKey: importCoverageKey(connection),
      queryFn: () => readImportCoverage(bridge, connection),
    })),
  });
}

/**
 * Each linked network's history import and the whole of it, for the first
 * run's "Importing Chats" screen: read from the coverage counts, and again
 * whenever a sync status hint says a connection moved.
 */
export function useImportProgress(accounts: readonly r<LinkedLocalAccount>[]): {
  rows: ImportRow[];
  overall: ImportOverall;
} {
  const connections = useMemo(() => syncedConnections(accounts), [accounts]);
  const coverages = useImportCoverage(connections);
  const rows = connections.map(
    (connection: r<LocalConnection>, index: number) =>
      importRow(connection.network, coverages[index]?.data),
  );
  return { rows, overall: importOverall(rows) };
}

/**
 * The import onto the phone of each linked chat app, with the screen's copy:
 * the counts, the phase and, past the budget, why it is stuck and the fix. It
 * reads the setup checklist and never waits on a Space or the server.
 *
 * @public No screen uses it yet: remove this tag when NU-12 imports it.
 */
export function usePhoneImports(): PhoneImports {
  const status = useSetupStatus();
  return useMemo(() => phoneImports(status), [status]);
}

/** Each synced connection's import coverage, none until it answers; read again on a sync status hint. */
function useCoverages(): readonly (
  r<ReadImportCoverageResponse> | undefined
)[] {
  const { accounts } = useLinkedAccounts();
  const connections = useMemo(() => syncedConnections(accounts), [accounts]);
  return useImportCoverage(connections).map((read) => read.data);
}

/**
 * Messages read of messages found for a Space, for its screen's line under
 * the status line. Null while the Space is not active (nothing is read).
 *
 * @public No screen uses it yet: remove this tag when NU-11 imports it.
 */
export function useSpaceMemoryProgress(
  status: GroupItem["status"],
): MemoryProgress | null {
  return spaceMemoryProgress(status, useCoverages());
}

/**
 * FTUE11's reading progress; null unless a Space was created.
 *
 * @public No screen uses it yet: remove this tag when NU-12 imports it.
 */
export function useAllSetMemoryProgress(): MemoryProgress | null {
  const { facts } = useSetupStatus();
  return allSetMemoryProgress(facts, useCoverages());
}
