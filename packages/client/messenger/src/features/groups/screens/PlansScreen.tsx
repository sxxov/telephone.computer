import type { StorePlanId } from "@common/contracts/plans";
import { useRouter } from "expo-router";
import { useState } from "react";
import type { LegalPage } from "../components/flow/LegalLinks";
import { PlansView } from "../components/flow/PlansView";
import { draftPlan } from "../draft";
import { useContactEnterprise } from "../hooks/useContactEnterprise";
import { updateDraft, useGroupDraft } from "../hooks/useGroupDraft";
import { useSubscribe } from "../hooks/useSubscribe";

/** All Plans in the new Space flow: the plan to go on with, chosen as a radio and taken back to the plan page. */
export function PlansScreen() {
  const router = useRouter();
  const draft = useGroupDraft();
  const plan = draftPlan(draft);
  const subscribe = useSubscribe(plan);
  const [legal, setLegal] = useState<LegalPage | null>(null);
  const contact = useContactEnterprise();
  return (
    <PlansView
      plans={subscribe.plans}
      plan={plan}
      onPlan={(next: StorePlanId) =>
        updateDraft((now) => ({ ...now, plan: next }))
      }
      onChoose={() => router.back()}
      onRestore={subscribe.restore}
      note={subscribe.note}
      status={subscribe.status}
      legal={legal}
      onLegal={setLegal}
      onContact={contact}
    />
  );
}
