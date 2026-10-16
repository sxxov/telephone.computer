import type {
  AuthResult,
  RequestPasswordReset,
  ResetPassword,
  SendVerificationEmail,
  SignInEmail,
  SignUpEmail,
} from "@common/contracts/http/auth";
import type { LocalConnection } from "@common/contracts/connector";
import * as Sentry from "@sentry/react-native";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import type { AppApi } from "../../api/app";
import { ApiError, type ApiClient, type ApiRoute } from "../../api/client";
import { useApi } from "../../api/context";
import { routes } from "../../api/routes";
import { closeConnector, openConnector } from "../../connectors/runtime";
import { forgetInstallationId } from "../../data/installation";
import { eraseLocalDatabase } from "../../db/local";
import { useReadModel } from "../../native/context";
import { eraseConnectors } from "../connections/unlink";
import { clearMediaCaches, refreshMediaReads } from "./cache";
import { deleteAccount } from "./deletion";
import {
  readDevicesPage,
  revokeDevice,
  type Device,
  type DevicesPage,
} from "./devices";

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
  | { kind: "signed_in"; userId: string; email: string }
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
      };
    case "unsupported":
      throw new ApiError("invalid_response", result.status);
    case "unauthenticated":
      return { kind: "signed_out" };
    case "upgrade_required":
      return { kind: "upgrade_required", minVersion: result.minVersion };
  }
}

export type AuthOutcome = { kind: "done" } | { kind: "failed"; code: string };

/** One /api/auth form submission; a failure carries the library's code. */
async function submitAuth<Req>(
  client: ApiClient,
  route: ApiRoute<Req, typeof AuthResult>,
  body: r<Req>,
): Promise<AuthOutcome> {
  const result = await client.call(route, body);
  if (result.kind !== "response") return { kind: "failed", code: result.kind };
  return result.status === 200
    ? { kind: "done" }
    : {
        kind: "failed",
        code: result.body.code ?? `status_${String(result.status)}`,
      };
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
  });
}

async function refreshAccount(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: accountKeys.all });
}

function useAuthMutation<Req>(
  route: ApiRoute<Req, typeof AuthResult>,
  refresh: boolean,
) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: r<Req>) =>
      submitAuth(configured(api).client, route, body),
    onSuccess: async (outcome) => {
      if (refresh && outcome.kind === "done") await refreshAccount(queryClient);
    },
  });
}

export const useSignIn = () =>
  useAuthMutation<SignInEmail>(routes.signIn, true);
export const useSignUp = () =>
  useAuthMutation<SignUpEmail>(routes.signUp, false);
export const useSendVerification = () =>
  useAuthMutation<SendVerificationEmail>(routes.sendVerification, false);
export const useRequestPasswordReset = () =>
  useAuthMutation<RequestPasswordReset>(routes.requestPasswordReset, false);
export const useResetPassword = () =>
  useAuthMutation<ResetPassword>(routes.resetPassword, false);

/** The account's devices that are not revoked, a page at a time. */
export function useDevices(account: r<SignedInAccount>) {
  const query = useInfiniteQuery({
    queryKey: accountKeys.devices(account.userId),
    queryFn: ({ pageParam, signal }) =>
      readDevicesPage(account.api.client, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<DevicesPage>) => last.next,
  });
  const items = useMemo(
    () => query.data?.pages.flatMap((page: r<DevicesPage>) => page.items) ?? [],
    [query.data],
  );
  return {
    items: items as readonly Device[],
    pending: query.isPending,
    error: query.error,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    retry: () => void query.refetch(),
  };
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
 * Deletes the account after the user confirmed with their password. Once the
 * server did, this phone forgets its session and installation id and drops what
 * the app cached for the account (P3-15).
 */
export function useDeleteAccount(account: r<SignedInAccount>) {
  const queryClient = useQueryClient();
  const { bridge } = useReadModel();
  return useMutation({
    mutationFn: (password: string) =>
      deleteAccount(account.api.client, password, {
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
    onSettled: () => refreshAccount(queryClient),
  });
}

/** Empties the media read cache of each connection (M10, U15) and has the screens read their media again. */
export function useClearMediaCache() {
  const queryClient = useQueryClient();
  const { bridge } = useReadModel();
  return useMutation({
    mutationFn: async (connections: readonly r<LocalConnection>[]) => {
      const cleared = await clearMediaCaches(
        { bridge, report: (error: unknown) => Sentry.captureException(error) },
        connections,
      );
      await refreshMediaReads(queryClient, connections);
      return cleared;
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
