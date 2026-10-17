import { useRouter } from "expo-router";
import { useState } from "react";
import type { StorePlanId } from "@common/contracts/plans";
import { creditText, restoreNote } from "../../billing/text";
import { useStoreBilling } from "../../billing/useStoreBilling";
import { usePaidAccount } from "../api";
import { CreationTimeout } from "../creation";
import {
  canSubscribe,
  pickedRows,
  type CreatedProgress,
  type GroupDraft,
} from "../draft";
import type { Period, PlanKey } from "../plans";
import type { ChatIdentity } from "../registration";
import type { CreateSpaceResult } from "../space-creation";
import { accountText, errorText, spaceResultText } from "../text";
import { useEveryChat } from "./useEveryChat";
import { useCreateSpace, type CreateSpaceInput } from "./useSpaceCreation";
import {
  resetDraft,
  setIssuedInvitations,
  setIssuedLink,
  updateDraft,
  useGroupDraft,
} from "./useGroupDraft";

/**
 * Why creating the Space stopped waiting (C131): it went on past its budget. The progress is saved, so
 * Subscribe again carries on from where it stopped and repeats nothing.
 */
export type SubscribeStuck = "creation_timeout";

/** The plan the subscription step offers: Personal, billed monthly (C134). */
const DEFAULT_CHOICE = { plan: "personal", period: "monthly" } as const;

/**
 * The store plan of a choice. Until the Plans screen is rebuilt on the catalogue (BP-05) it still offers its
 * placeholder Space and Space Plus, which are the Personal and Team plans.
 */
function storePlanOf(plan: PlanKey | StorePlanId): StorePlanId {
  return plan === "space" ? "personal" : plan === "plus" ? "team" : plan;
}

/** What one try at creating the Space carries: the draft's choices, and where the draft learns how far it got. */
function createInput(
  draft: r<GroupDraft>,
  rows: readonly r<ChatIdentity>[],
): r<CreateSpaceInput> {
  return {
    request: {
      name: draft.name.trim(),
      all: draft.all,
      chats: pickedRows(draft, rows),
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
  };
}

/**
 * What happens when creating the Space answers: the flow ends at Chats, and when the server issued invitation
 * codes or the invite link the new Space opens after it, where the owner sends them.
 */
function createHandlers(
  go: r<{ toChats: () => void; toSpace: (groupId: string) => void }>,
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
      go.toChats();
      if (result.invitations.length > 0 || result.link !== null)
        go.toSpace(result.groupId);
    },
    onError: (error: unknown) => {
      setStatus(errorText(error));
      setStuck(error instanceof CreationTimeout ? "creation_timeout" : null);
    },
  };
}

/**
 * Subscribe on the subscription step and Continue on All Plans (C129): the plan and period are bought through
 * the native store, whose transaction the server turns into a Space to create, and the Space is then created.
 * A build with `EXPO_PUBLIC_PILOT_GRANTS=1` skips the purchase and runs the operator-granted creation, for the
 * end-to-end stack. On success the flow ends at Chats; when the server issued invitation codes or the invite
 * link, the new Space opens after it, where the owner sends them. `status` is what went wrong; `note` is what the person is
 * waiting on, or what a restore found.
 */
export function useSubscribe(
  choice: r<{ plan: PlanKey | StorePlanId; period: Period }> = DEFAULT_CHOICE,
) {
  const router = useRouter();
  const paid = usePaidAccount();
  const draft = useGroupDraft();
  const { chats, reading } = useEveryChat();
  const create = useCreateSpace(paid);
  const billing = useStoreBilling(paid);
  const [status, setStatus] = useState("");
  const [note, setNote] = useState("");
  const [stuck, setStuck] = useState<SubscribeStuck | null>(null);
  const createSpace = () =>
    create.mutate(
      createInput(draft, chats.rows),
      createHandlers(
        {
          toChats: () => router.dismissTo("/chats"),
          toSpace: (id) =>
            router.push({ pathname: "/groups/[id]", params: { id } }),
        },
        setStatus,
        setStuck,
      ),
    );
  const subscribe = async () => {
    setStatus("");
    setNote("");
    setStuck(null);
    try {
      const outcome = await billing.buy({ plan: storePlanOf(choice.plan) });
      if (outcome.kind === "ready") return createSpace();
      if (outcome.kind === "pending")
        setNote(creditText(outcome, billing.platform));
      else setStatus(creditText(outcome, billing.platform));
    } catch (error) {
      setStatus(errorText(error));
    }
  };
  const restore = async () => {
    if (billing.busy) return;
    setStatus("");
    try {
      setNote(restoreNote(await billing.restore(), billing.platform));
    } catch (error) {
      setStatus(errorText(error));
    }
  };
  // The stores sell monthly plans only (C134), so a yearly choice has nothing to buy.
  const offered =
    choice.period === "monthly" && billing.offers(storePlanOf(choice.plan));
  return {
    subscribe: () => void subscribe(),
    restore: () => void restore(),
    subscribing: billing.busy || create.isPending,
    canSubscribe:
      offered &&
      canSubscribe(draft, { account: paid.kind === "ready", reading }),
    status:
      status !== ""
        ? status
        : paid.kind !== "ready"
          ? accountText(paid.kind)
          : offered
            ? ""
            : creditText({ kind: "unavailable" }, billing.platform),
    note,
    /** Set when creating the Space went past its budget; null otherwise. */
    stuck,
  };
}
