import { CreationTimeout } from "../creation";
import type { CreateSpaceResult } from "../space-creation";
import { errorText, spaceResultText } from "../text";
import { resetDraft } from "./useGroupDraft";

/**
 * Why creating the Space stopped waiting (C131): it went on past its budget. The progress is saved, so
 * Subscribe again carries on from where it stopped and repeats nothing.
 */
export type SubscribeStuck = "creation_timeout";

/**
 * What happens when creating the Space answers: the flow goes on to the import gift (C134), whose Continue ends it
 * at Chats; when the plan had no seat for the people invited (C134), the new Space opens after that, where its
 * owner sees its seats and upgrades.
 */
export function createHandlers(
  go: r<{ toGift: (groupId: string, share: boolean) => void }>,
  setStatus: (text: string) => void,
  setStuck: (stuck: SubscribeStuck | null) => void,
) {
  return {
    onSuccess: (result: r<CreateSpaceResult>) => {
      setStatus(spaceResultText(result));
      setStuck(null);
      if (result.kind !== "created") return;
      resetDraft();
      go.toGift(result.groupId, result.seatsRefused);
    },
    onError: (error: unknown) => {
      setStatus(errorText(error));
      setStuck(error instanceof CreationTimeout ? "creation_timeout" : null);
    },
  };
}
