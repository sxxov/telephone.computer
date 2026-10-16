import type { AuthProvider, ProviderToken } from "@common/contracts/http/auth";
import { createNonce } from "./nonce";

// Native sign-in with Apple and Google (C126). The functions here take the
// native libraries as parameters, so unit tests pass fakes; native-providers.ts
// wires the real ones.
//
// What the nonce does at each provider (read from the libraries' sources, expo-apple-authentication 57.0.2
// and react-native-nitro-google-signin 2.3.0): the app sends the provider the nonce string unhashed.
// - Apple: expo-apple-authentication copies the `nonce` option to ASAuthorizationAppleIDRequest.nonce
//   unchanged, and the OS puts that string in the identity token's `nonce` claim.
// - Google: the library passes the configured nonce unchanged to Credential Manager on Android
//   (GetSignInWithGoogleOption.setNonce) and to GIDSignIn on iOS (signIn(withPresenting:...nonce:)),
//   and Google puts it in the ID token's `nonce` claim. The library's own default is the SHA-256 hex of a
//   UUID, but it never hashes a nonce the app gives it.
// So the string the app sends to the API is the token's claim directly (OpenID Connect Core: the nonce is
// passed through unmodified). The API also accepts the SHA-256 hex form, which this app does not use.

/**
 * What a native sign-in answered. A token carries the nonce the provider was
 * asked to put in it, and the person's name when the provider handed one over:
 * Apple does so once, at the first sign-in, and Google at each. The name is for
 * the first-run screen only and is never sent to the API.
 */
type ProviderSignIn =
  | ({ kind: "token"; name?: string } & ProviderToken)
  | { kind: "cancelled" }
  | { kind: "unavailable" };

/** Asks the signed-in user's provider for a fresh identity token. */
export type NativeSignIn = (provider: AuthProvider) => Promise<ProviderSignIn>;

/** The part of expo-apple-authentication a sign-in uses (iOS only). */
export interface AppleLibrary {
  signInAsync(options: { readonly nonce: string }): Promise<{
    readonly identityToken: string | null;
    readonly fullName?: {
      readonly givenName: string | null;
      readonly familyName: string | null;
    } | null;
  }>;
}

/** The OAuth client ids of the build. The identity token's audience is the web client id on both phones. */
export type GoogleClientIds = {
  readonly webClientId: string;
  /** Needed on iOS only. */
  readonly iosClientId: string;
};

/**
 * The part of react-native-nitro-google-signin a sign-in uses: it configures
 * the library with the client ids and the nonce, then presents the explicit
 * "Sign in with Google" flow.
 */
export interface GoogleLibrary {
  signIn(params: {
    readonly webClientId: string;
    readonly iosClientId: string;
    readonly nonce: string;
  }): Promise<{
    readonly type: "success" | "noSavedCredentialFound" | "cancelled";
    readonly data: {
      readonly idToken: string;
      readonly user?: { readonly name: string | null };
    } | null;
  }>;
}

/** The `code` of a native library's error, or null for any other error. */
function errorCode(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  )
    return error.code;
  return null;
}

// expo-modules-core derives these from its exception classes.
const APPLE_CANCELED = "ERR_REQUEST_CANCELED";
const APPLE_UNAVAILABLE = "ERR_UNAVAILABLE";
// react-native-nitro-google-signin's statusCodes.
const GOOGLE_CANCELED = "SIGN_IN_CANCELLED";
const GOOGLE_NO_PLAY_SERVICES = "PLAY_SERVICES_NOT_AVAILABLE";

/** The parts of a name, joined and trimmed; undefined when there is none. */
function joinedName(
  parts: readonly (string | null | undefined)[],
): string | undefined {
  const name = parts
    .filter(
      (part: string | null | undefined) => part !== null && part !== undefined,
    )
    .join(" ")
    .trim();
  return name === "" ? undefined : name;
}

/** Sign in with Apple: the identity token of a request that carried `nonce`. Any error but a cancel or an unsupported phone is rethrown. */
async function signInWithApple(
  apple: r<AppleLibrary>,
  nonce: string,
): Promise<ProviderSignIn> {
  try {
    const credential = await apple.signInAsync({ nonce });
    if (credential.identityToken === null || credential.identityToken === "")
      throw new Error("Apple returned no identity token");
    const name = joinedName([
      credential.fullName?.givenName,
      credential.fullName?.familyName,
    ]);
    return {
      kind: "token",
      token: credential.identityToken,
      nonce,
      ...(name === undefined ? {} : { name }),
    };
  } catch (error) {
    const code = errorCode(error);
    if (code === APPLE_CANCELED) return { kind: "cancelled" };
    if (code === APPLE_UNAVAILABLE) return { kind: "unavailable" };
    throw error;
  }
}

/**
 * Sign in with Google: the explicit "Sign in with Google" flow (Android
 * Credential Manager, iOS GIDSignIn). No client ids means the build is not set
 * up for Google.
 */
async function signInWithGoogle(
  google: r<GoogleLibrary>,
  ids: r<GoogleClientIds> | null,
  nonce: string,
): Promise<ProviderSignIn> {
  if (ids === null) return { kind: "unavailable" };
  try {
    const response = await google.signIn({ ...ids, nonce });
    switch (response.type) {
      case "cancelled":
        return { kind: "cancelled" };
      case "noSavedCredentialFound":
        return { kind: "unavailable" };
      case "success":
        if (response.data === null || response.data.idToken === "")
          throw new Error("Google returned no identity token");
        {
          const name = joinedName([response.data.user?.name]);
          return {
            kind: "token",
            token: response.data.idToken,
            nonce,
            ...(name === undefined ? {} : { name }),
          };
        }
    }
  } catch (error) {
    const code = errorCode(error);
    if (code === GOOGLE_CANCELED) return { kind: "cancelled" };
    if (code === GOOGLE_NO_PLAY_SERVICES) return { kind: "unavailable" };
    throw error;
  }
}

export type NativeProviders = {
  readonly randomBytes: (length: number) => Uint8Array;
  readonly apple: AppleLibrary;
  readonly google: GoogleLibrary;
  /** Null when this build has no Google client ids for the phone it runs on. */
  readonly googleClientIds: GoogleClientIds | null;
};

/** A sign-in for either provider, each attempt with a fresh nonce. */
export function createNativeSignIn(
  providers: r<NativeProviders>,
): NativeSignIn {
  return (provider) => {
    const nonce = createNonce(providers.randomBytes);
    return provider === "apple"
      ? signInWithApple(providers.apple, nonce)
      : signInWithGoogle(providers.google, providers.googleClientIds, nonce);
  };
}
