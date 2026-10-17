import { SpaceIcon } from "../../../../ui/components/SpaceIcon";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { SpaceIconLook } from "../../icon";
import {
  billingNote,
  planDetails,
  priceLine,
  type PlanOffer,
} from "../../plans";
import type { SubscribeStuck } from "../../hooks/createHandlers";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { PurchaseStatusSection } from "./PurchaseStatusSection";
import { StepFrame, StepProgressSection, useFrameBottom } from "./StepFrame";

export type SubscriptionViewProps = {
  name: string;
  /** The Space's chosen icon, or null for none: its name's first letter is drawn instead. */
  icon: SpaceIconLook | null;
  /** "3 chats", or "All chats" with Select All. */
  chats: string;
  /** The plan Subscribe buys, with the store's price. */
  plan: r<PlanOffer>;
  /** Not now: leaves the flow without a Space. */
  onNotNow: () => void;
  /** See all plans. */
  onPlans: () => void;
  onSubscribe: () => void;
  subscribing: boolean;
  /** Creating the Space went past its budget (C131): the reason and the way on replace the wait. */
  stuck: SubscribeStuck | null;
  /** Subscribe has what it needs: a signed-in account, a name and chats. */
  canSubscribe: boolean;
  /** The last try's answer, or "". */
  status: string;
  onRestore: () => void;
  /** What the person is waiting on, or what a restore found, or "". */
  note: string;
};

/** The bottom action's label: the try that is running, the way on after a stuck one, or Subscribe. */
function subscribeLabel(props: r<SubscriptionViewProps>): string {
  if (props.subscribing) return "Subscribing…";
  return props.stuck === null ? "Subscribe" : "Try again";
}

/**
 * Step 4 as a native form: the Space's header with its chosen icon, its plan
 * with the store's price and what it includes (C134), the way to see all plans,
 * and what is happening under them. Subscribe buys through the store, Restore
 * purchase is the button above it, and Not now is the bar's button and
 * dismisses the flow.
 */
export function SubscriptionView(props: r<SubscriptionViewProps>) {
  const theme = useTheme();
  const bottom = useFrameBottom("text");
  return (
    <StepFrame
      trailing={{ label: "Not now", onPress: props.onNotNow }}
      primary={{
        label: subscribeLabel(props),
        onPress: props.onSubscribe,
        disabled: props.subscribing || !props.canSubscribe,
      }}
      secondary={{
        label: "Restore purchase",
        variant: "text",
        onPress: props.onRestore,
      }}
    >
      <FormScreen bottomInset={bottom}>
        <StepProgressSection step="plan" />
        <FormSection>
          <FormRow
            title={props.name}
            subtitle={`Your new Space · ${props.chats}`}
            leading={
              <SpaceIcon look={props.icon} name={props.name} size={40} />
            }
          />
        </FormSection>
        <FormSection title="Plan" footer={billingNote(theme.platform)}>
          <FormRow
            title={props.plan.name}
            value={priceLine(props.plan)}
            subtitle={planDetails(props.plan)}
          />
          <FormRow
            tone="tint"
            title="See all plans"
            chevron
            onPress={props.onPlans}
          />
        </FormSection>
        <PurchaseStatusSection
          subscribing={props.subscribing}
          stuck={props.stuck}
          note={props.note}
          status={props.status}
        />
      </FormScreen>
    </StepFrame>
  );
}
