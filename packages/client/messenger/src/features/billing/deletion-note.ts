import { deletionMessage } from "../account/deletion";
import type { Subscription } from "./requests";
import { deletionSubscriptionNote } from "./text";

type Deps = {
  /** Reads the person's store subscriptions from the server. */
  read: () => Promise<readonly r<Pick<Subscription, "store" | "state">>[]>;
  platform: "ios" | "android";
  /** Where a failed read is reported. */
  report: (error: unknown) => void;
};

/**
 * What the account deletion's confirmation says (P3-22), read when the confirmation opens and not before: what is
 * erased, then what the person's store subscriptions need. A read that fails is reported, and the confirmation
 * then says what the phone's own store needs, so it is never left without the words about a subscription that
 * would keep charging.
 */
export async function loadConfirmationMessage(deps: r<Deps>): Promise<string> {
  try {
    return deletionMessage(
      deletionSubscriptionNote(await deps.read(), deps.platform),
    );
  } catch (error) {
    deps.report(error);
    return deletionMessage(deletionSubscriptionNote(null, deps.platform));
  }
}
