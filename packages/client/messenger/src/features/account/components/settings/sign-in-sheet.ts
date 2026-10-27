import type { NativeStackNavigationOptions } from "expo-router";
import { SOMETHING_WENT_WRONG } from "../../../../lib/copy";
import { failureText } from "../../messages";
import type { SignInOutcome } from "../../sign-in";

/** The route of the sign-in sheet that Settings opens over itself. */
export const SIGN_IN_ROUTE = "/settings/sign-in";

/**
 * How the sign-in sheet is presented over Settings (C132): the platform's own
 * sheet, half height or full, with the grabber on iOS and a bar that carries
 * the title and the system Close button. The route holds it in one place; the
 * screen only fills the bar and the sheet.
 */
export const SIGN_IN_SHEET: NativeStackNavigationOptions = {
  title: "Sign In",
  presentation: "formSheet",
  sheetAllowedDetents: [0.5, 1],
  sheetGrabberVisible: true,
};

/** What the sheet does once a sign-in has answered. */
export type SignInSheetStep =
  { kind: "close" } | { kind: "stay" } | { kind: "failed"; message: string };

/**
 * The sheet closes when the person is signed in (Settings, underneath, reads
 * the account again), stays for a prompt the person cancelled, and says why
 * when the sign-in failed. Unlike the first run's welcome, nothing goes on
 * after it: the first run is not started again from Settings.
 */
export function signInSheetStep(outcome: r<SignInOutcome>): SignInSheetStep {
  switch (outcome.kind) {
    case "done":
      return { kind: "close" };
    case "cancelled":
      return { kind: "stay" };
    case "failed":
      return {
        kind: "failed",
        message: failureText(outcome.code, SOMETHING_WENT_WRONG),
      };
  }
}
