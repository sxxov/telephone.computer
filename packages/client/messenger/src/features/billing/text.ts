import { restoreText } from "../groups/plans";
import type { CreditOutcome, RestoreOutcome } from "./credit";

/** Why getting a Space did not finish, in words; "" when nothing needs saying (the person cancelled). */
export function creditText(
  outcome: r<CreditOutcome>,
  platform: "ios" | "android",
): string {
  switch (outcome.kind) {
    case "ready":
    case "cancelled":
      return "";
    case "pending":
      return platform === "ios"
        ? "Your purchase is waiting for approval. Your Space is created once the App Store confirms it."
        : "Your purchase is waiting for Google Play. Your Space is created once it is confirmed.";
    case "refused":
      return outcome.reason === "wrong_account"
        ? "This purchase belongs to another account."
        : "The purchase could not be verified. You can restore it from this screen.";
    case "already_subscribed":
      return "This account's subscription already runs a Space. Cancel it in the store, or buy another plan there.";
    case "unavailable":
      return "Subscriptions are not available in this build yet.";
    case "failed":
      return "The purchase did not go through. Try again, or restore it if you were charged.";
  }
}

/** What a restore found, in words. */
export function restoreNote(
  outcome: r<RestoreOutcome>,
  platform: "ios" | "android",
): string {
  switch (outcome.kind) {
    case "restored":
      return "Your purchase was restored. Continue to create your Space.";
    case "none":
      return restoreText(platform);
    case "pending":
      return "Your purchase is waiting for the store to confirm it.";
    case "other_account":
      return "The purchase on this store account belongs to another account.";
    case "unavailable":
      return "Subscriptions are not available in this build yet.";
  }
}
