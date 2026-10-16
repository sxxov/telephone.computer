import type { AuthProvider, AuthResult } from "@common/contracts/http/auth";
import type { ApiClient, ApiRoute } from "../../api/client";
import { routes } from "../../api/routes";
import type { NativeSignIn } from "../../auth/providers";

export type AuthOutcome = { kind: "done" } | { kind: "failed"; code: string };

/** One /api/auth submission; a failure carries the library's code. */
export async function submitAuth<Req>(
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

/**
 * How a sign-in with a provider ended. A cancelled native prompt changes
 * nothing; a failure carries the API's code, or `unavailable` when the phone
 * or this build cannot sign in with that provider. A sign-in that went through
 * carries the person's name when the provider handed it over.
 */
export type SignInOutcome =
  | { kind: "done"; name?: string }
  | { kind: "failed"; code: string }
  | { kind: "cancelled" };

/**
 * Signs in with the identity token the provider's native prompt returns,
 * together with the nonce the app asked it to put in the token (C126). The
 * API sets the session cookie the client keeps.
 */
export async function signInWithProvider(
  client: ApiClient,
  provider: AuthProvider,
  nativeSignIn: NativeSignIn,
): Promise<SignInOutcome> {
  const native = await nativeSignIn(provider);
  switch (native.kind) {
    case "cancelled":
      return { kind: "cancelled" };
    case "unavailable":
      return { kind: "failed", code: "unavailable" };
    case "token": {
      const outcome = await submitAuth(client, routes.signInSocial, {
        provider,
        idToken: { token: native.token, nonce: native.nonce },
      });
      return outcome.kind === "done" && native.name !== undefined
        ? { kind: "done", name: native.name }
        : outcome;
    }
  }
}
