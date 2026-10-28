import type { AuthProvider } from "@common/contracts/http/auth";
import type { LocalConnection } from "@common/contracts/connector";
import * as Sentry from "@sentry/react-native";
import {
  infiniteQueryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useMemo } from "react";
import type { AppApi } from "../../api/app";
import { ApiError, type ApiClient } from "../../api/client";
import { useApi } from "../../api/context";
import { routes } from "../../api/routes";
import { usePagedRead } from "../../lib/query/usePagedRead";
import { nativeSignIn } from "../../auth/native-providers";
import { closeConnector, openConnector } from "../../connectors/runtime";
import { forgetInstallationId } from "../../data/installation";
import { eraseLocalDatabase } from "../../db/local";
import { useReadModel } from "../../native/context";
import { clearCopies } from "../media/device-file";
import { readModelKeys } from "../../native/read-model";
import { reportStuck } from "../../stuck-report";
import { eraseConnectors } from "../connections/unlink";
import { clearMediaCaches, refreshMediaReads } from "./cache";
import { useDeletionMessageLoader } from "../billing/useDeletionMessageLoader";
import { confirmAndDeleteAccount, type DeleteOutcome } from "./deletion";
import {
  readDevicesWithin,
  revokeDevice,
  type Device,
  type DevicesPage,
} from "./devices";
import { saveProfileName } from "./profile";
import { signInWithProvider, submitAuth } from "./sign-in";
import {
  countMutedChats,
  readCacheSize,
  type CacheSize,
  type MutedCount,
} from "./storage";
import { ACCOUNT_STALE_MS, DEVICES_RETRY_MS } from "../../limits";

export const accountKeys = {
  all: ["account"] as const,
  me: ["account", "me"] as const,
  devices: (userId: string) => ["account", "devices", userId] as const,
};

/** A signed-in account on this phone. */
export type SignedInAccount = {
  readonly api: AppApi;
  readonly userId: string;
};

export type Account =
  | {
      kind: "signed_in";
      userId: string;
      email: string;
      /** The name the person goes by; null when they have none yet. */
      name: string | null;
      /**
       * The sign-in providers linked to the account; empty when the API did not
       * say (an older API), and the screens then offer this build's providers.
       */
      providers: readonly AuthProvider[];
    }
  | { kind: "signed_out" }
  | { kind: "upgrade_required"; minVersion: string };

/** GET /v2/me, reduced to what the screens show. */
async function readAccount(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<Account> {
  const result = await client.call(routes.me, undefined, signal);
  switch (result.kind) {
    case "response":
      if (result.status !== 200)
        throw new ApiError("invalid_response", result.status);
      return {
        kind: "signed_in",
        userId: result.body.userId,
        email: result.body.email,
        name: result.body.name,
        providers: result.body.providers ?? [],
      };
    case "unsupported":
      throw new ApiError("invalid_response", result.status);
    case "unauthenticated":
      return { kind: "signed_out" };
    case "upgrade_required":
      return { kind: "upgrade_required", minVersion: result.minVersion };
  }
}

function configured(api: AppApi | null): AppApi {
  if (api === null) throw new Error("No API is configured for this build");
  return api;
}

export function useAccount() {
  const api = useApi();
  return useQuery({
    queryKey: accountKeys.me,
    queryFn: ({ signal }) => readAccount(configured(api).client, signal),
    enabled: api !== null,
    staleTime: ACCOUNT_STALE_MS,
  });
}

/**
 * The signed-in account, or null while it is unknown or there is none. The
 * object is the same until the user or the API changes, so hooks that take
 * it do not start over on every render.
 */
export function useSignedInAccount(): SignedInAccount | null {
  const api = useApi();
  const account = useAccount();
  const userId =
    account.data?.kind === "signed_in" ? account.data.userId : null;
  return useMemo(
    () => (api === null || userId === null ? null : { api, userId }),
    [api, userId],
  );
}

async function refreshAccount(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: accountKeys.all });
}

/**
 * Saves the name the person goes by (M13). A name the account already has is
 * not sent again. The account is read again once it is saved, so Settings and
 * the Chats header show it.
 */
export function useSaveProfileName() {
  const api = useApi();
  const queryClient = useQueryClient();
  const account = useAccount();
  const known = account.data?.kind === "signed_in" ? account.data.name : null;
  return useMutation({
    mutationFn: (name: string) =>
      saveProfileName(configured(api).client, name, known),
    onSuccess: () => refreshAccount(queryClient),
  });
}

/**
 * Signs in with Apple or Google (C126): the native prompt returns an identity
 * token, the API checks it and sets the session cookie, and the account is read
 * again. An unexpected error from the native prompt is reported and thrown.
 */
export function useSignInWithProvider() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: AuthProvider) =>
      signInWithProvider(configured(api).client, provider, nativeSignIn),
    onSuccess: async (outcome) => {
      if (outcome.kind === "done") await refreshAccount(queryClient);
    },
    onError: (error: unknown) => {
      // A sign-in that got no answer is a stuck first-run step, not a crash.
      if (error instanceof ApiError && error.code === "timeout")
        reportStuck({
          step: "sign_in",
          code: "timeout",
          durationMs: error.waitedMs ?? 0,
        });
      else Sentry.captureException(error);
    },
  });
}

/** The account's devices that are not revoked, a page at a time. */
export function useDevices(account: r<SignedInAccount>) {
  return usePagedRead(
    infiniteQueryOptions({
      queryKey: accountKeys.devices(account.userId),
      queryFn: ({ pageParam, signal }) =>
        readDevicesWithin(account.api.client, pageParam, signal),
      // One retry after a short pause, then the group says it could not read (the budget is `DEVICES_READ_MS` each).
      retry: 1,
      retryDelay: DEVICES_RETRY_MS,
      initialPageParam: null as string | null,
      getNextPageParam: (last: r<DevicesPage>) => last.next,
    }),
    { pick: (page: r<DevicesPage>) => page.items },
  );
}

/**
 * Revokes one of the account's devices. Revoking this phone ends its session
 * on the server, so it forgets the session here as signing out does, and its
 * installation id, so signing in again registers a new device (P3-14).
 */
export function useRevokeDevice(account: r<SignedInAccount>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (device: r<Device>) =>
      revokeDevice(account.api.client, device, {
        forgetSession: () => account.api.cookies.clear(),
        forgetInstallation: forgetInstallationId,
      }),
    onSettled: () => refreshAccount(queryClient),
  });
}

/**
 * Deletes the account after the user confirmed with their provider: Apple or
 * Google asks again, and the fresh identity token goes to the server (C126).
 * Once the server deleted the account, this phone forgets its session and
 * installation id and drops what the app cached for it (P3-15). `onOutcome`
 * hears each answer even after the screen that asked has gone: once the
 * account is deleted, the screens read it again and leave the signed-in view.
 * `loadConfirmationMessage()` reads what the confirmation tells the person, and is for it to call as it opens:
 * what is erased, and what their store subscriptions need.
 */
export function useDeleteAccount(
  account: r<SignedInAccount>,
  onOutcome?: (outcome: DeleteOutcome) => void,
) {
  const queryClient = useQueryClient();
  const { bridge } = useReadModel();
  const loadConfirmationMessage = useDeletionMessageLoader(account);
  const mutation = useMutation({
    mutationFn: (provider: AuthProvider) =>
      confirmAndDeleteAccount(account.api.client, provider, nativeSignIn, {
        forgetSession: () => account.api.cookies.clear(),
        forgetInstallation: forgetInstallationId,
        eraseDatabase: async () => {
          try {
            await eraseLocalDatabase();
            return true;
          } catch (error) {
            Sentry.captureException(error);
            return false;
          }
        },
        clearCaches: async () => queryClient.clear(),
        eraseConnectors: () =>
          eraseConnectors({
            bridge,
            open: openConnector,
            close: closeConnector,
            report: (error: unknown) => Sentry.captureException(error),
          }),
      }),
    onSuccess: (outcome: DeleteOutcome) => onOutcome?.(outcome),
    onSettled: () => refreshAccount(queryClient),
  });
  // What the confirmation says (P3-22), read when it opens.
  return { ...mutation, loadConfirmationMessage };
}

/** Empties the media read cache of each connection (M10, U15) and has the screens read their media again. */
export function useClearMediaCache() {
  const queryClient = useQueryClient();
  const { bridge } = useReadModel();
  return useMutation({
    mutationFn: async (connections: readonly r<LocalConnection>[]) => {
      const cleared = await clearMediaCaches(
        {
          bridge,
          clearCopies,
          report: (error: unknown) => Sentry.captureException(error),
        },
        connections,
      );
      await refreshMediaReads(queryClient, connections);
      return cleared;
    },
  });
}

const reportError = (error: unknown) => Sentry.captureException(error);

/**
 * What the media read caches of the connections hold now (M13), for the size
 * Settings shows before Clear; undefined until every connection answered. A
 * clear reads it again (it is under the media reads' key).
 */
export function useMediaCacheSize(
  connections: readonly r<LocalConnection>[],
): r<CacheSize> | undefined {
  const { bridge } = useReadModel();
  return useQueries({
    queries: connections.map((connection: r<LocalConnection>) => ({
      queryKey: readModelKeys.mediaCacheSize(connection),
      queryFn: () =>
        readCacheSize({ bridge, report: reportError }, [connection]),
    })),
    combine: (results: readonly r<UseQueryResult<CacheSize>>[]) =>
      combineSizes(
        results.map((result: r<UseQueryResult<CacheSize>>) => result.data),
      ),
  });
}

function combineSizes(
  sizes: readonly (r<CacheSize> | undefined)[],
): CacheSize | undefined {
  if (sizes.some((size: r<CacheSize> | undefined) => size === undefined))
    return undefined;
  const known = sizes as readonly r<CacheSize>[];
  return {
    bytes: known.reduce(
      (sum: number, size: r<CacheSize>) => sum + size.bytes,
      0,
    ),
    files: known.reduce(
      (sum: number, size: r<CacheSize>) => sum + size.files,
      0,
    ),
    failed: known.flatMap((size: r<CacheSize>) => size.failed),
  };
}

/**
 * How many chats the sources muted across the connections (M13), undefined
 * until every connection answered. It is read when Settings opens.
 */
export function useMutedChats(
  connections: readonly r<LocalConnection>[],
): r<MutedCount> | undefined {
  const { bridge } = useReadModel();
  return useQueries({
    queries: connections.map((connection: r<LocalConnection>) => ({
      queryKey: readModelKeys.mutedChats(connection),
      queryFn: () =>
        countMutedChats({ bridge, report: reportError }, [connection]),
    })),
    combine: (results: readonly r<UseQueryResult<MutedCount>>[]) => {
      const counts = results.map(
        (result: r<UseQueryResult<MutedCount>>) => result.data,
      );
      if (
        counts.some((count: r<MutedCount> | undefined) => count === undefined)
      )
        return undefined;
      const known = counts as readonly r<MutedCount>[];
      return {
        muted: known.reduce(
          (sum: number, count: r<MutedCount>) => sum + count.muted,
          0,
        ),
        failed: known.flatMap((count: r<MutedCount>) => count.failed),
      };
    },
  });
}

/** Signs out on the API, then forgets the session on this device either way. */
export function useSignOut() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { client, cookies } = configured(api);
      try {
        return await submitAuth(client, routes.signOut, {});
      } finally {
        await cookies.clear();
      }
    },
    onSettled: () => refreshAccount(queryClient),
  });
}
