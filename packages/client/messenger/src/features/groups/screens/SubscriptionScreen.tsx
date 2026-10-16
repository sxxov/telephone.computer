import { useRouter } from "expo-router";
import { useState } from "react";
import { SubscriptionView } from "../components/flow/SubscriptionView";
import { chatsSummary } from "../draft";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { useGroupDraft } from "../hooks/useGroupDraft";
import { useSubscribe } from "../hooks/useSubscribe";
import { FLOW_ROUTES } from "../steps";

/** Step 4 of the new Space flow: the plan, and Subscribe. */
export function SubscriptionScreen() {
  const router = useRouter();
  const nav = useFlowNavigation("plan");
  const draft = useGroupDraft();
  const subscribe = useSubscribe();
  const [restored, setRestored] = useState(false);
  return (
    <SubscriptionView
      name={draft.name.trim() === "" ? "Your Space" : draft.name.trim()}
      chats={chatsSummary(draft)}
      onBack={nav.back}
      onPlans={() => router.push(FLOW_ROUTES.plans)}
      onSubscribe={subscribe.subscribe}
      subscribing={subscribe.subscribing}
      canSubscribe={subscribe.canSubscribe}
      status={subscribe.status}
      // Billing is not built (P3-19): there is never an earlier purchase.
      onRestore={() => setRestored(true)}
      restored={restored}
    />
  );
}
