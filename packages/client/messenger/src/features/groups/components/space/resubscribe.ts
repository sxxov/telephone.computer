import type { ResubscribeOutcome } from "../../../billing/resubscribe";
import type { useStoreBilling } from "../../../billing/useStoreBilling";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";

type Billing = ReturnType<typeof useStoreBilling>;

/**
 * The Resubscribe row of a paused Space (P3-22), for its owner only: null when
 * the Space cannot be paid again from here, otherwise the row with whether a
 * purchase is already running (it is then disabled).
 */
export function resubscribeRow(
  group: r<Pick<GroupItem, "status" | "role">>,
  billing: r<Pick<Billing, "canResubscribe" | "busy">>,
  start: () => void,
): { busy: boolean; onPress: () => void } | null {
  return billing.canResubscribe(group)
    ? { busy: billing.busy, onPress: start }
    : null;
}

/** Says how something ended, under its title: the app's dialog (`dialogs.tell`). */
type Tell = (title: string, message: string) => void;

/**
 * Pays the paused Space again through the store, and says how it ended: the
 * words for each outcome, nothing when the person cancelled, and the
 * request's own words when it failed.
 */
export async function resubscribeAndTell(
  billing: r<{
    resubscribe: (groupId: string) => Promise<ResubscribeOutcome>;
    resubscribeWords: Billing["resubscribeWords"];
  }>,
  groupId: string,
  tell: Tell,
): Promise<void> {
  try {
    const words = billing.resubscribeWords(await billing.resubscribe(groupId));
    if (words !== "") tell("Resubscribe", words);
  } catch (error) {
    tell("Resubscribe", errorText(error));
  }
}
