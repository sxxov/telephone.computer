import { useRouter } from "expo-router";
import { useState } from "react";
import { SubscriptionView } from "../components/flow/SubscriptionView";
import type { LegalPage } from "../components/flow/LegalLinks";
import {
  chatsSummary,
  draftPlan,
  recommendedPlan,
  seatsWanted,
} from "../draft";
import { iconLook } from "../icon";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { updateDraft, useGroupDraft } from "../hooks/useGroupDraft";
import { useSubscribe } from "../hooks/useSubscribe";
import { offerFor, renewalNote, seatsNote } from "../plans";
import { FLOW_ROUTES } from "../steps";

/** "3 chats · 2 invited": what the Space holds and who it invites. */
function summaryOf(draft: r<Parameters<typeof chatsSummary>[0]>): string {
  const invited = draft.emails.length;
  return invited === 0
    ? chatsSummary(draft)
    : `${chatsSummary(draft)} · ${String(invited)} invited`;
}

/**
 * Step 4 of the new Space flow, the plan page (C137): the plan that fits who was invited, or the one chosen on All
 * Plans, and Subscribe. A plan too small for who was invited says so, with the plan that fits one tap away.
 */
export function SubscriptionScreen() {
  const router = useRouter();
  const nav = useFlowNavigation("plan");
  const draft = useGroupDraft();
  const chosen = draftPlan(draft);
  const subscribe = useSubscribe(chosen);
  const [legal, setLegal] = useState<LegalPage | null>(null);
  const offer = offerFor(subscribe.plans, chosen);
  const fits = offerFor(subscribe.plans, recommendedPlan(draft));
  const note =
    fits.id === offer.id ? null : seatsNote(offer, seatsWanted(draft), fits);
  const name = draft.name.trim() === "" ? "Your Space" : draft.name.trim();
  return (
    <SubscriptionView
      name={name}
      icon={iconLook(draft.icon)}
      summary={summaryOf(draft)}
      plan={offer}
      seats={
        note === null
          ? null
          : {
              note,
              fits,
              onSwitch: () => updateDraft((now) => ({ ...now, plan: fits.id })),
            }
      }
      onNotNow={nav.leave}
      onPlans={() => router.push(FLOW_ROUTES.plans)}
      onSubscribe={subscribe.subscribe}
      subscribing={subscribe.subscribing}
      stuck={subscribe.stuck}
      canSubscribe={subscribe.canSubscribe}
      status={subscribe.status}
      onRestore={subscribe.restore}
      note={subscribe.note}
      renewal={renewalNote(offer, subscribe.platform)}
      legal={legal}
      onLegal={setLegal}
    />
  );
}
