import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import {
  createNativeSignIn,
  type AppleLibrary,
  type GoogleClientIds,
  type GoogleLibrary,
} from "./providers";

// The one place that wires the real native sign-in libraries (C126). They need
// a development build; unit tests exercise providers.ts with fakes.

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "";
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? "";

/** The Google client ids this build carries; null when it is not set up for Google on this phone. */
const googleClientIds: GoogleClientIds | null =
  webClientId !== "" && (Platform.OS !== "ios" || iosClientId !== "")
    ? { webClientId, iosClientId }
    : null;

/** Sign in with Apple is an iOS feature (C126). */
export const appleSignInAvailable = Platform.OS === "ios";
export const googleSignInAvailable = googleClientIds !== null;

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
export const nativeSignIn = createNativeSignIn({
  randomBytes: Crypto.getRandomBytes,
  apple,
  google,
  googleClientIds,
});
