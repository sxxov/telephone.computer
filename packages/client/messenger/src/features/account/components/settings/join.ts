import type { JoinGroupResult } from "@common/contracts/http/groups";
import { errorText } from "../../../groups/text";
import { joinText } from "../../settings-text";

/** The title of the alert that says a code did not work. */
export const JOIN_FAILED_TITLE = "Couldn't join this Space";

/**
 * Why a try at joining a Space did not work, in words; null when it did (the
 * Space is in the list then). A request that failed outright is as much a
 * reason as the server's refusal of the code.
 */
export function joinFailure(
  attempt: r<{ kind: JoinGroupResult["kind"] } | { error: unknown }>,
): string | null {
  const reason =
    "error" in attempt ? errorText(attempt.error) : joinText(attempt.kind);
  return reason === "" ? null : reason;
}
