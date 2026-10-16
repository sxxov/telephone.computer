import { useRouter } from "expo-router";
import { useState } from "react";
import { usePaidAccount, useCreateSpace } from "../api";
import { canSubscribe, pickedRows, type CreatedProgress } from "../draft";
import type { CreateSpaceResult } from "../space-creation";
import { accountText, errorText, spaceResultText } from "../text";
import { useEveryChat } from "./useEveryChat";
import {
  resetDraft,
  setIssuedInvitations,
  setIssuedLink,
  updateDraft,
  useGroupDraft,
} from "./useGroupDraft";

/**
 * Subscribe on the subscription step and Continue on All Plans: both run the
 * pilot-grant creation until billing is built. On success the flow ends at
 * Chats; when the server issued invitation codes or the invite link, the new
 * Space opens after it, where the owner sends them.
 */
export function useSubscribe() {
  const router = useRouter();
  const paid = usePaidAccount();
  const draft = useGroupDraft();
  const { chats, reading } = useEveryChat();
  const create = useCreateSpace(paid);
  const [status, setStatus] = useState("");
  const subscribe = () => {
    setStatus("");
    create.mutate(
      {
        request: {
          name: draft.name.trim(),
          all: draft.all,
          chats: pickedRows(draft, chats.rows),
          icon: draft.icon,
          emails: draft.emails,
          // People marked "Invited" get the link too: the server knows no contact's address.
          link: draft.link || draft.contacts.size > 0,
          created: draft.created,
        },
        onProgress: (created: r<CreatedProgress>) =>
          updateDraft((now) => ({
            ...now,
            created: { ...created, invited: [...created.invited] },
          })),
      },
      {
        onSuccess: (result: r<CreateSpaceResult>) => {
          setStatus(spaceResultText(result));
          if (result.kind !== "created") return;
          resetDraft();
          setIssuedInvitations(result.invitations);
          setIssuedLink(result.link);
          router.dismissTo("/chats");
          if (result.invitations.length > 0 || result.link !== null)
            router.push({
              pathname: "/groups/[id]",
              params: { id: result.groupId },
            });
        },
        onError: (error: unknown) => setStatus(errorText(error)),
      },
    );
  };
  return {
    subscribe,
    subscribing: create.isPending,
    canSubscribe: canSubscribe(draft, {
      account: paid.kind === "ready",
      reading,
    }),
    status:
      status !== ""
        ? status
        : paid.kind === "ready"
          ? ""
          : accountText(paid.kind),
  };
}
