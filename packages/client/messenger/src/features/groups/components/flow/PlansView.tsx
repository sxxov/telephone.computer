import type { StorePlanId } from "@common/contracts/plans";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { continueLabel, offerFor, type PlanOffer } from "../../plans";
import type { SubscribeStuck } from "../../hooks/createHandlers";
import { PlanSections } from "./PlanSections";
import { PurchaseStatusSection } from "./PurchaseStatusSection";
import { StepFrame, useFrameBottom } from "./StepFrame";

export type PlansViewProps = {
  /** The catalogue's plans with the store's prices. */
  plans: readonly r<PlanOffer>[];
  plan: StorePlanId;
  onPlan: (plan: StorePlanId) => void;
  onContinue: () => void;
  subscribing: boolean;
  /** Creating the Space went past its budget (C131): the reason and the way on replace the wait. */
  stuck: SubscribeStuck | null;
  canContinue: boolean;
  /** The last try's answer, or "". */
  status: string;
  onRestore: () => void;
  /** What the person is waiting on, or what a restore found, or "". */
  note: string;
  /** The legal link just pressed, whose page is not published yet; null when none. */
  legal: "terms" | "privacy" | null;
  onLegal: (page: "terms" | "privacy") => void;
  /** Enterprise's Contact us. */
  onContact: () => void;
};

const LEGAL_TEXT = {
  terms: "The Terms of Service will be available at launch.",
  privacy: "The Privacy Policy will be available at launch.",
} as const;

function LegalSection(props: r<Pick<PlansViewProps, "legal" | "onLegal">>) {
  return (
    <FormSection
      {...(props.legal === null ? {} : { footer: LEGAL_TEXT[props.legal] })}
    >
      <FormRow
        tone="tint"
        title="Terms of Service"
        onPress={() => props.onLegal("terms")}
      />
      <FormRow
        tone="tint"
        title="Privacy Policy"
        onPress={() => props.onLegal("privacy")}
      />
    </FormSection>
  );
}

/** The bottom action's label: the try that is running, the way on after a stuck one, or Continue with the plan. */
function continueText(props: r<PlansViewProps>, chosen: r<PlanOffer>): string {
  if (props.subscribing) return "Subscribing…";
  return props.stuck === null ? continueLabel(chosen) : "Try again";
}

/**
 * All Plans as a native form under the large title (C134): Personal, Team and
 * Company with the store's prices, seats, monthly messages and support, one
 * chosen, and Enterprise, which is a way to ask. Continue buys the chosen plan
 * through the store. Terms and Privacy are the last rows.
 */
export function PlansView(props: r<PlansViewProps>) {
  const bottom = useFrameBottom("text");
  const chosen = offerFor(props.plans, props.plan);
  return (
    <StepFrame
      primary={{
        label: continueText(props, chosen),
        onPress: props.onContinue,
        disabled: props.subscribing || !props.canContinue,
      }}
      secondary={{
        label: "Restore purchase",
        variant: "text",
        onPress: props.onRestore,
      }}
    >
      <FormScreen bottomInset={bottom}>
        <PlanSections
          plans={props.plans}
          chosen={props.plan}
          current={null}
          onChoose={props.onPlan}
          onContact={props.onContact}
        />
        <PurchaseStatusSection
          subscribing={props.subscribing}
          stuck={props.stuck}
          note={props.note}
          status={props.status}
        />
        <LegalSection legal={props.legal} onLegal={props.onLegal} />
      </FormScreen>
    </StepFrame>
  );
}
