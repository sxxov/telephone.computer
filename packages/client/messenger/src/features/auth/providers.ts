import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../auth/native-providers";

/** Which providers this build can sign in with: Apple where the phone has it, Google where the build is set up for it. */
export function signInProviders(): { apple: boolean; google: boolean } {
  return { apple: appleSignInAvailable, google: googleSignInAvailable };
}
