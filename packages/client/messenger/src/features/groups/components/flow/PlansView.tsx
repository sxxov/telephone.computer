import type { StorePlanId } from "@common/contracts/plans";
import { FlowPage } from "../../../../ui";
import { type PlanOffer, offerFor } from "../../plans";
import { EnterpriseLink, LegalLinks, type LegalPage } from "./LegalLinks";
import { PlanChoices } from "./PlanSections";
import { PurchaseStatus } from "./PurchaseStatus";

export type PlansViewProps = {
  /** The catalogue's plans with the store's prices. */
  plans: readonly r<PlanOffer>[];
  plan: StorePlanId;
  onPlan: (plan: StorePlanId) => void;
  /** Goes back to the plan page with the chosen plan, where Subscribe buys it. */
  onChoose: () => void;
  /** Restore purchase, a text button above the primary (ui.md 3.9). */
  onRestore: () => void;
  /** What a restore found, or "". */
  note: string;
  /** What went wrong, or "". */
  status: string;
  legal: LegalPage | null;
  onLegal: (page: LegalPage) => void;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

/**
 * All Plans (C134, C137, ui.md 3.9): Personal, Team and Company as cards with their icons, the store's prices and
 * what each includes as bullets, one chosen as a radio (§0 R-5, R3-54, R3-55, R3-56); what a restore found;
 * Enterprise's link; and the legal pages as links at the very bottom. "Continue with" takes the plan back to Your
 * Space, the one place that buys, with the price on its button and the renewal terms beside it. Restore purchase is
 * a text button above it.
 */
export function PlansView(props: r<PlansViewProps>) {
  const chosen = offerFor(props.plans, props.plan);
  return (
    <FlowPage
      title="All Plans"
      action={{
        primary: {
          label: `Continue with ${chosen.name}`,
          onPress: props.onChoose,
        },
        secondary: {
          label: "Restore purchase",
          onPress: props.onRestore,
          emphasis: "tertiary",
        },
      }}
    >
      <PlanChoices
        plans={props.plans}
        chosen={props.plan}
        onChoose={props.onPlan}
      />
      <PurchaseStatus
        subscribing={false}
        stuck={null}
        note={props.note}
        status={props.status}
      />
      <EnterpriseLink onContact={props.onContact} />
      <LegalLinks legal={props.legal} onLegal={props.onLegal} />
    </FlowPage>
  );
}
