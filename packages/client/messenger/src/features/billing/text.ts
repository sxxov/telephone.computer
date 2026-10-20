import { platformText } from "../../lib/platform/text";
import { planName, renewalDay, restoreText } from "../groups/plans";
import type { ChangeOutcome } from "./change";
import type { CreditOutcome, RestoreOutcome } from "./credit";
import type { Subscription } from "./requests";
import type { ResubscribeOutcome } from "./resubscribe";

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
      return platformText(
        {
          ios: "Your purchase is waiting for approval. Your Space is created once the App Store confirms it.",
          android:
            "Your purchase is waiting for Google Play. Your Space is created once it is confirmed.",
        },
        platform,
      );
    case "refused":
      return outcome.reason === "wrong_account"
        ? "This purchase belongs to another account."
        : "The purchase could not be verified. You can restore it from this screen.";
    case "already_subscribed":
      return "This account's subscription already runs a Space. Cancel it in the store, or buy another plan there.";
    case "no_free_slot":
      return "This store account already pays for as many Spaces as it can hold. Contact us to add more.";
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

/** How resubscribing a paused Space ended, in words; "" when nothing needs saying (the person cancelled). */
export function resubscribeText(
  outcome: r<ResubscribeOutcome>,
  platform: "ios" | "android",
): string {
  switch (outcome.kind) {
    case "resubscribed":
      return "Your Space is paid again. AI and sharing come back on in a moment.";
    case "cancelled":
      return "";
    case "pending":
      return platformText(
        {
          ios: "Your purchase is waiting for approval. Your Space resumes once the App Store confirms it.",
          android:
            "Your purchase is waiting for Google Play. Your Space resumes once it is confirmed.",
        },
        platform,
      );
    case "not_billable":
      return "This Space can't be paid again: it may have expired, or it is already paid. Your purchase is kept and can start a new Space.";
    case "refused":
    case "already_subscribed":
    case "unavailable":
    case "failed":
      return creditText(outcome, platform);
  }
}

/** What changing a Space's plan came to, in words: `note` is what happened or what is awaited, `status` what went wrong. */
export function changeText(
  outcome: r<ChangeOutcome>,
  platform: "ios" | "android",
): { note: string; status: string } {
  const note = (text: string) => ({ note: text, status: "" });
  const status = (text: string) => ({ note: "", status: text });
  switch (outcome.kind) {
    case "changed":
      return note(`Your plan is now ${planName(outcome.plan)}.`);
    case "scheduled":
      return note(
        `Your plan changes to ${planName(outcome.plan)} on ${renewalDay(outcome.at)}. Until then you keep the plan you have.`,
      );
    case "cancelled":
      return note("");
    case "pending":
      return note(
        platformText(
          {
            ios: "Your change is waiting for approval. Your plan changes once the App Store confirms it.",
            android:
              "Your change is waiting for Google Play. Your plan changes once it is confirmed.",
          },
          platform,
        ),
      );
    case "refused":
      return status("The change could not be verified. Try again in a moment.");
    case "same_plan":
      return status("This is already your plan.");
    case "no_subscription":
      return status("This Space's plan can't be changed in the app.");
    case "not_held":
      return status(
        "This subscription was bought with another store account, so it can't be changed from this one.",
      );
    case "unavailable":
      return status("Plan changes are not available in this build yet.");
    case "failed":
      return status("The change did not go through. Try again.");
  }
}

const APP_STORE_NOTE =
  "Deleting your account does not cancel your App Store subscription. To stop being charged, cancel it in Settings: tap your name, then Subscriptions.";
const GOOGLE_PLAY_NOTE =
  "Your Google Play subscription is cancelled for you when your account is deleted.";

/**
 * What the deletion confirmation says about the person's store subscriptions (P3-22). Apple's subscriptions are
 * the person's to end, so one that still pays gets the way to cancel it; Google Play's are cancelled by the
 * server. `subscriptions` is null while they are not known: an iPhone can only hold an App Store one, so it
 * says the Apple words rather than nothing. "" when there is nothing to say.
 */
export function deletionSubscriptionNote(
  subscriptions: readonly r<Pick<Subscription, "store" | "state">>[] | null,
  platform: "ios" | "android",
): string {
  if (subscriptions === null)
    return platformText({ ios: APP_STORE_NOTE, android: "" }, platform);
  const paying = subscriptions.filter(
    (one) => one.state === "active" || one.state === "grace",
  );
  return [
    paying.some((one) => one.store === "app_store") ? APP_STORE_NOTE : "",
    paying.some((one) => one.store === "google_play") ? GOOGLE_PLAY_NOTE : "",
  ]
    .filter((note) => note !== "")
    .join(" ");
}
