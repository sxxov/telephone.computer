import { CreationTimeout } from "../creation";
import type { CreateSpaceResult } from "../space-creation";
import { errorText, spaceResultText } from "../text";
import {
  resetDraft,
  setIssuedInvitations,
  setIssuedLink,
} from "./useGroupDraft";

/**
 * Why creating the Space stopped waiting (C131): it went on past its budget. The progress is saved, so
 * Subscribe again carries on from where it stopped and repeats nothing.
 */
export type SubscribeStuck = "creation_timeout";

/**
 * What happens when creating the Space answers: the flow goes on to the import gift (C134), whose Continue ends it
 * at Chats; when the server issued invitation codes or the invite link, the new Space opens after that, where the
 * owner sends them.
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
      setIssuedInvitations(result.invitations);
      setIssuedLink(result.link);
      go.toGift(
        result.groupId,
        result.invitations.length > 0 || result.link !== null,
      );
    },
    onError: (error: unknown) => {
      setStatus(errorText(error));
      setStuck(error instanceof CreationTimeout ? "creation_timeout" : null);
    },
  };
}
