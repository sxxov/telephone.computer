import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import { PLATFORM } from "../lib/platform/platform";
import {
  createNativeSignIn,
  type AppleLibrary,
  type GoogleClientIds,
  type GoogleLibrary,
  type NativeSignIn,
} from "./providers";

// The one place that wires the real native sign-in libraries (C126). They need
// a development build; unit tests exercise providers.ts with fakes.

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "";
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? "";

/** The Google client ids this build carries; null when it is not set up for Google on this phone. */
const googleClientIds: GoogleClientIds | null =
  webClientId !== "" && (PLATFORM !== "ios" || iosClientId !== "")
    ? { webClientId, iosClientId }
    : null;

// An end-to-end build (UI-10) signs in through the local stack instead of a native prompt. Every read of
// EXPO_PUBLIC_E2E_SIGN_IN stays a literal comparison, so Metro folds it away in any other build and the
// e2e-sign-in module is not bundled.
/**
 * Sign in with Apple is an iOS feature (C126). A build signed by a free Apple account has no entitlement for it
 * (EXPO_PUBLIC_APPLE_SIGN_IN=0, app.config.ts), so it offers Google alone.
 */
export const appleSignInAvailable =
  PLATFORM === "ios" && process.env.EXPO_PUBLIC_APPLE_SIGN_IN !== "0";
export const googleSignInAvailable =
  googleClientIds !== null || process.env.EXPO_PUBLIC_E2E_SIGN_IN === "1";

const apple: AppleLibrary = {
  // The identity token carries the user's email only when the email scope is
  // requested. The full name is not: Apple hands it to the app once, in the
  // native credential and not in the token, and the sign-in request has no
  // field for it. The first-run screen reads it to fill in "About You".
  signInAsync: ({ nonce }) =>
    AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce,
    }),
};

const google: GoogleLibrary = {
  // Imported when first used: the library creates its native object when it
  // loads, and a build that is not set up for Google never needs it.
  async signIn(params) {
    const { GoogleOneTapSignIn } =
      await import("react-native-nitro-google-signin");
    GoogleOneTapSignIn.configure(params);
    return GoogleOneTapSignIn.presentExplicitSignIn();
  },
};

/** The app's native sign-in for either provider. */
export const nativeSignIn: NativeSignIn =
  process.env.EXPO_PUBLIC_E2E_SIGN_IN === "1"
    ? async (provider) => {
        const { createE2eSignIn, parseE2eOrigin } =
          await import("./e2e-sign-in");
        return createE2eSignIn(
          parseE2eOrigin(process.env.EXPO_PUBLIC_E2E_SIGN_IN_URL),
          (url: string) => fetch(url),
        )(provider);
      }
    : createNativeSignIn({
        randomBytes: Crypto.getRandomBytes,
        apple,
        google,
        googleClientIds,
      });
