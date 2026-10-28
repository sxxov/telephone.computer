import type { LocalConnection } from "@common/contracts/connector";
import type {
  ChatCoverage,
  ReadImportCoverageResponse,
  ReadSyncStatusResponse,
  SyncStatusChange,
} from "@common/contracts/native/sync";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { ConnectorRuntime } from "../../../modules/connector-runtime";
import { appApi } from "../../api/app";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { getInstallationId } from "../../data/installation";
import { PLATFORM } from "../../lib/platform/platform";
import { appPlatform } from "../../native/app";
import { subscribeSyncStatusChange } from "../../native/bridge";
import { useLinkedAccounts } from "../connections/api";
import { usePaidAccount, usePaidGroupOf, useSelection } from "../groups/api";
import { invalidatePendingClears } from "../memories/queries";
import { invalidateRememberRequests } from "../memories/remember";
import { invalidateJobStreams } from "../suggestions/api";
import { useReadModel } from "../../native/context";
import type { ReadConnection } from "../../native/read-model";
import { scheduleBackgroundSync } from "./background";
import {
  chatCoverageKey,
  importCoverageKey,
  readChatCoverage,
  readImportCoverage,
} from "./coverage";
import {
  allSetMemoryProgress,
  spaceMemoryProgress,
  spaceReading,
  type MemoryProgress,
} from "./memory-progress";
import { phoneImports, type PhoneImports } from "./phone-import";
import { resumeOnForeground, resumeSync, selectionHints } from "./resume";
import { runSync } from "./start";
import { useSetupStatus } from "./setup";
import { setupReports } from "./setup-reports";
import {
  controlSpaceHistory,
  readSpaceUsage,
  usageKey,
  type HistoryAction,
} from "./usage-requests";
import {
  deviceSync,
  spaceGift,
  usageStatus,
  type SpaceGift,
  type UsageStatus,
} from "./usage-status";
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
    if (PLATFORM !== "android" || userId === null) return;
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
        void queryClient.invalidateQueries({
          queryKey: chatCoverageKey(change),
        });
        void invalidateJobStreams(queryClient, change);
        void invalidateRememberRequests(queryClient);
        void invalidatePendingClears(queryClient);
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
 * The import onto the phone of each linked chat app, with the screen's copy:
 * the counts, the phase and, past the budget, why it is stuck and the fix. It
 * reads the setup checklist and never waits on a Space or the server.
 */
export function usePhoneImports(): PhoneImports {
  const status = useSetupStatus();
  return useMemo(() => phoneImports(status), [status]);
}

/** The linked chat apps' connections the sync service runs for. */
function useSyncedConnections(): readonly LocalConnection[] {
  const { accounts } = useLinkedAccounts();
  return useMemo(() => syncedConnections(accounts), [accounts]);
}

/** Each synced connection's import coverage, none until it answers; read again on a sync status hint. */
function useCoverages(): readonly (
  r<ReadImportCoverageResponse> | undefined
)[] {
  return useImportCoverage(useSyncedConnections()).map((read) => read.data);
}

/**
 * Each synced connection's coverage by chat, none until it answers, read
 * again on a sync status hint. Reads only while `enabled`: the chats of a
 * Select All Space need only the totals.
 */
function useChatCoverages(
  enabled: boolean,
): readonly (ReadonlyMap<string, ChatCoverage> | undefined)[] {
  const { bridge } = useReadModel();
  const connections = useSyncedConnections();
  return useQueries({
    queries: connections.map((connection: r<LocalConnection>) => ({
      queryKey: chatCoverageKey(connection),
      queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
        readChatCoverage(bridge, connection, signal),
      enabled,
    })),
  }).map((read) => read.data);
}

/**
 * Messages read of messages found for one Space, for its screen's line under
 * the status line: the share of the chats the Space's selection names (every
 * chat for Select All), counted once the selection is read. Null while the
 * Space is unknown or not active (nothing is read).
 */
export function useSpaceMemoryProgress(groupId: string): MemoryProgress | null {
  const paid = usePaidAccount();
  const { group } = usePaidGroupOf(paid, groupId);
  const { read } = useSelection(
    paid.kind === "ready" ? paid.account : null,
    groupId,
  );
  const selection = read.kind === "ready" ? read.selection : null;
  const totals = useCoverages();
  const chats = useChatCoverages(selection?.mode === "explicit");
  return group === null
    ? null
    : spaceMemoryProgress(group.status, spaceReading(selection, totals, chats));
}

/**
 * FTUE11's reading progress, the phone's total; null unless a Space was
 * created.
 */
export function useAllSetMemoryProgress(): MemoryProgress | null {
  const { facts } = useSetupStatus();
  return allSetMemoryProgress(facts, useCoverages());
}

/**
 * One Space's message usage and where its history stands (BP-04), read again when a `group_usage` or
 * `group_entitlement` feed entry names the Space (its key is under the account's groups, C120). Disabled without a
 * signed-in account.
 */
function useSpaceUsage(groupId: string) {
  const paid = usePaidAccount();
  const account = paid.kind === "ready" ? paid.account : null;
  return useQuery({
    queryKey: usageKey(account?.userId ?? "", groupId),
    queryFn: ({ signal }) => {
      if (account === null) throw new Error("Space usage needs an account");
      return readSpaceUsage(account.api.client, groupId, signal);
    },
    enabled: account !== null,
    // A Space's usage is content-free like the other panels' reads: one more try, then the section says it could not
    // read and offers Try again, never endless shimmer (C146).
    retry: 1,
  });
}

/** Each synced connection's sync status, none until it answers; read again on a sync status hint. */
function useDeviceStatuses(): readonly r<ReadSyncStatusResponse>[] {
  const { bridge } = useReadModel();
  const connections = useSyncedConnections();
  const reads = useQueries({
    queries: connections.map((connection: r<LocalConnection>) => ({
      queryKey: syncKeys.status(connection),
      queryFn: () =>
        bridge.readSyncStatus({
          network: connection.network,
          connectionId: connection.connectionId,
          generation: connection.generation,
        }),
    })),
  });
  return useMemo(
    () => reads.flatMap((read) => (read.data === undefined ? [] : [read.data])),
    [reads],
  );
}

/**
 * The status of one Space's sync (BP-04): up to date, analysing the latest messages, paused to save usage, paused
 * by the member, or stopped for want of monthly messages, with the figures and the action each offers; null until
 * the Space's usage is read.
 */
export function useSpaceSyncStatus(groupId: string): UsageStatus | null {
  const usage = useSpaceUsage(groupId);
  const statuses = useDeviceStatuses();
  return useMemo(
    () => usageStatus(usage.data, deviceSync(statuses)),
    [usage.data, statuses],
  );
}

/**
 * One Space's sync status as a read: its status once the usage is known (the phone's last answer counts until it is
 * read again), whether the read gave up, and asking again. The section lays itself out from the first frame, so it
 * needs to know "not yet" from "could not".
 */
export function useSpaceSyncRead(groupId: string): {
  status: UsageStatus | null;
  failed: boolean;
  retry: () => void;
} {
  const usage = useSpaceUsage(groupId);
  const status = useSpaceSyncStatus(groupId);
  return {
    status,
    failed: status === null && usage.isError,
    retry: () => void usage.refetch(),
  };
}

/** The import gift a Space started with (C134), read from its usage: being read, not readable, or its credits. */
export function useSpaceGift(groupId: string): SpaceGift {
  const usage = useSpaceUsage(groupId);
  return spaceGift(usage.data, usage.isError);
}

/**
 * Continue, pause or resume a Space's history (BP-04). The answer is the Space's usage after the change, which
 * replaces the cached one, and the phone's sync services hear it at once, so a resumed history asks again and a
 * paused one parks without waiting for the change feed.
 */
export function useHistoryControl(groupId: string) {
  const paid = usePaidAccount();
  const queryClient = useQueryClient();
  const account = paid.kind === "ready" ? paid.account : null;
  return useMutation({
    mutationFn: (action: HistoryAction) => {
      if (account === null) throw new Error("Space history needs an account");
      return controlSpaceHistory(account.api.client, groupId, action);
    },
    onSuccess: (usage) => {
      if (account !== null)
        queryClient.setQueryData(usageKey(account.userId, groupId), usage);
      selectionHints.emit();
    },
  });
}
