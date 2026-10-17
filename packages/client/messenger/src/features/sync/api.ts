import type { LocalConnection } from "@common/contracts/connector";
import type { SyncStatusChange } from "@common/contracts/native/sync";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { useEffect, useMemo } from "react";
import { AppState, Platform } from "react-native";
import { ConnectorRuntime } from "../../../modules/connector-runtime";
import { appApi } from "../../api/app";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { deviceModel } from "../../data/device-model";
import {
  forgetInstallationId,
  getInstallationId,
} from "../../data/installation";
import { appPlatform } from "../../native/app";
import { subscribeSyncStatusChange } from "../../native/bridge";
import { invalidateRememberRequests } from "../memories/remember";
import { invalidateJobStreams } from "../suggestions/api";
import { useReadModel } from "../../native/context";
import type { ReadConnection } from "../../native/read-model";
import { scheduleBackgroundSync } from "./background";
import { readImportCoverage } from "./coverage";
import { registerDeviceAtStart } from "./device-registration";
import {
  importOverall,
  importRow,
  type ImportOverall,
  type ImportRow,
} from "./import-progress";
import { resumeSync, selectionHints } from "./resume";
import { runSync } from "./start";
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
  coverage: (connection: r<ReadConnection>) =>
    [
      "importCoverage",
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
  // This phone is a device of the account from the first start signed in, not
  // only once it first shares a chat: the sync service and the push
  // capability both need it, and a Space can be created before any chat exists.
  useEffect(() => {
    if (appApi === null || userId === null) return;
    void registerDeviceAtStart(
      appApi.client,
      {
        read: getInstallationId,
        forget: forgetInstallationId,
        model: deviceModel(Platform),
      },
      selectionHints.emit,
      (error: unknown) => Sentry.captureException(error),
    );
  }, [userId]);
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
          queryKey: syncKeys.coverage(change),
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
      queryKey: syncKeys.coverage(connection),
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
