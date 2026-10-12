import type {
  AuthResult,
  RequestPasswordReset,
  ResetPassword,
  SendVerificationEmail,
  SignInEmail,
  SignUpEmail,
} from "@common/contracts/http/auth";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { AppApi } from "../../api/app";
import { ApiError, type ApiClient, type ApiRoute } from "../../api/client";
import { useApi } from "../../api/context";
import { routes } from "../../api/routes";

export const accountKeys = {
  all: ["account"] as const,
  me: ["account", "me"] as const,
  session: ["account", "session"] as const,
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

export type AuthIdentity = { userId: string; sessionId: string } | null;

/** The Better Auth session ids the legacy paid-group screens are scoped by. */
async function readAuthIdentity(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<AuthIdentity> {
  const result = await client.call(routes.session, undefined, signal);
  if (result.kind !== "response") return null;
  if (result.status !== 200)
    throw new ApiError("invalid_response", result.status);
  const body = result.body;
  return body === null
    ? null
    : { userId: body.user.id, sessionId: body.session.id };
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

export function useAuthIdentity() {
  const api = useApi();
  return useQuery({
    queryKey: accountKeys.session,
    queryFn: ({ signal }) => readAuthIdentity(configured(api).client, signal),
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
