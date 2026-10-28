import type { AuthProvider } from "@common/contracts/http/auth";
import { SOMETHING_WENT_WRONG } from "../../lib/copy";
import { failureText } from "../account/messages";
import type { SignInOutcome } from "../account/sign-in";
import type { InventoryState } from "../connections/api";
import { pathAfterSignIn } from "./first-run";

/** What the welcome screen does once a sign-in has answered. */
export type SignInStep =
  | { kind: "stay" }
  | { kind: "failed"; message: string }
  | {
      kind: "go";
      path: string;
      /** The first run is over: the phone already has a chat app linked. */
      finish: boolean;
      /** The provider's name for the person, for "About You". */
      name: { value: string; source: string } | null;
    };

/**
 * The next step after signing in with `provider`: on to the first run or, on a
 * phone that already has a chat app linked, to Chats; nowhere for a cancelled
 * prompt; a message for a failure.
 */
export function afterSignIn(
  outcome: r<SignInOutcome>,
  provider: AuthProvider,
  linkedCount: number,
): SignInStep {
  switch (outcome.kind) {
    case "cancelled":
      return { kind: "stay" };
    case "failed":
      return {
        kind: "failed",
        message: failureText(outcome.code, SOMETHING_WENT_WRONG),
      };
    case "done": {
      const next = pathAfterSignIn(linkedCount);
      return {
        kind: "go",
        ...next,
        name:
          outcome.name === undefined
            ? null
            : {
                value: outcome.name,
                source: provider === "apple" ? "Apple" : "Google",
              },
      };
    }
  }
}

/**
 * Whether the step waits: a finished sign-in decides between the first run and Chats by the chat apps this phone has
 * linked, and the phone reads them (a few milliseconds, one network after another), so a sign-in that answers first must
 * not take a returning person who has one through the first run (WE3). Anything else needs no inventory.
 */
export function waitsForLinkedApps(
  outcome: r<SignInOutcome>,
  inventory: InventoryState,
): boolean {
  return outcome.kind === "done" && inventory === "loading";
}
