import { useRouter } from "expo-router";
import { useState } from "react";
import type { StorePlanId } from "@common/contracts/plans";
import { creditText, restoreNote } from "../../billing/text";
import { useStagingBypassPhone } from "../../billing/useStagingBypassPhone";
import { useStoreBilling } from "../../billing/useStoreBilling";
import { usePaidAccount } from "../api";
import {
  canSubscribe,
  pickedRows,
  type CreatedProgress,
  type GroupDraft,
} from "../draft";
import type { ChatIdentity } from "../registration";
import { giftHref } from "../steps";
import { accountText, errorText } from "../text";
import { createHandlers, type SubscribeStuck } from "./createHandlers";
import { useEveryChat } from "./useEveryChat";
import { useCreateSpace, type CreateSpaceInput } from "./useSpaceCreation";
import { updateDraft, useGroupDraft } from "./useGroupDraft";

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
      linkToken: draft.linkToken,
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
 * Subscribe on the subscription step and Continue on All Plans (C129): the plan is bought through the native
 * store, whose transaction the server turns into a Space to create, and the Space is then created. A build with
 * `EXPO_PUBLIC_PILOT_GRANTS=1` skips the purchase and runs the operator-granted creation, for the end-to-end
 * stack. A staging build (`EXPO_PUBLIC_STAGING_PLAN_BYPASS=1`) first asks the API whether its linked WhatsApp number is
 * on the staging allowlist and, if so, creates the Space with no purchase (C150). On success the flow goes on to the import gift (C134). `status` is what went wrong; `note` is what the
 * person is waiting on, or what a restore found; `plans` the catalogue with the store's prices.
 */
export function useSubscribe(plan: StorePlanId) {
  const router = useRouter();
  const paid = usePaidAccount();
  const draft = useGroupDraft();
  const { chats, reading } = useEveryChat();
  const create = useCreateSpace(paid);
  const billing = useStoreBilling(paid);
  const bypassPhone = useStagingBypassPhone();
  const [status, setStatus] = useState("");
  const [note, setNote] = useState("");
  const [stuck, setStuck] = useState<SubscribeStuck | null>(null);
  const createSpace = () =>
    create.mutate(
      createInput(draft, chats.rows),
      createHandlers(
        {
          toGift: (groupId, share) => router.replace(giftHref(groupId, share)),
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
      const outcome = await billing.buy({ plan, phone: bypassPhone });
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
  // A staging build's number may be on the allowlist, which needs no store product (C150).
  const offered = billing.offers(plan) || bypassPhone !== null;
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
    /** The catalogue's plans with the store's prices as they arrive. */
    plans: billing.plans,
    platform: billing.platform,
  };
}
