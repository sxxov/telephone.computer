import { ProviderToken } from "@common/contracts/http/auth";
import { ArkErrors } from "arktype";
import type { NativeSignIn } from "./providers";

// The sign-in of an end-to-end build (plan064 UI-10). Maestro cannot drive the native Apple and Google
// prompts, so a build made with EXPO_PUBLIC_E2E_SIGN_IN=1 asks the local stack (scripts/mobile-e2e-stack.ts)
// for an identity token signed by its fake provider, and the app then calls the real sign-in endpoint with it,
// as it does after a native prompt. Only native-providers.ts reaches this file, and only behind that flag, so
// Metro leaves it out of every other build (tests/client/messenger/e2e-sign-in-bundle.e2e.test.ts).

/** The part of fetch a sign-in uses; tests pass a fake. */
type E2eFetch = (url: string) => Promise<Response>;

/** Raised when the stack does not hand out a token; the build cannot sign in without it. */
class E2eSignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "E2eSignInError";
  }
}

/** The stack's origin from config: plain HTTP on this machine only, as the app's own API origin is. */
export function parseE2eOrigin(configured: string | undefined): string {
  if (configured === undefined || configured === "")
    throw new E2eSignInError("EXPO_PUBLIC_E2E_SIGN_IN_URL is not set");
  const url = new URL(configured);
  if (
    url.protocol !== "http:" ||
    (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new E2eSignInError("Invalid EXPO_PUBLIC_E2E_SIGN_IN_URL");
  return url.origin;
}

/**
 * A sign-in that takes the provider's token from the stack at `origin`
 * (`GET /sign-in-token?provider=`, answering the token and the nonce it carries).
 */
export function createE2eSignIn(
  origin: string,
  fetchToken: E2eFetch,
): NativeSignIn {
  return async (provider) => {
    const response = await fetchToken(
      `${origin}/sign-in-token?provider=${provider}`,
    );
    if (!response.ok)
      throw new E2eSignInError(
        `The e2e sign-in stack answered ${String(response.status)}`,
      );
    const token = ProviderToken(await response.json());
    if (token instanceof ArkErrors)
      throw new E2eSignInError("The e2e sign-in stack sent an unusable token");
    return { kind: "token", ...token };
  };
}
