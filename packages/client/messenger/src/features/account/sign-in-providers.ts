import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../auth/native-providers";
import { dialogs } from "../../ui";

/** Which providers this build can sign in with: the sheet offers each. */
export const SHEET_PROVIDERS = {
  apple: appleSignInAvailable,
  google: googleSignInAvailable,
} as const;

/** A sign-in that failed, in the app's dialog: the reason, and what to do about it. */
export function tellSignInFailure(message: string): void {
  void dialogs.tell({ title: "Couldn't sign in", message });
}
