import { useState } from "react";
import { SpaceIcon } from "../../../../ui/components/SpaceIcon";
import { IconTile } from "../../../../ui/components/IconTile";
import { FormNavRow } from "../../../../ui/form/FormNavRow";
import { FormPlain } from "../../../../ui/form/FormPlain";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { SpaceIconLook } from "../../icon";
import { renewalNote, subscribeLabel, type PlanOffer } from "../../plans";
import type { SubscribeStuck } from "../../hooks/createHandlers";
import { LegalLinks, type LegalPage } from "./LegalLinks";
import { PlanHero } from "./PlanHero";
import { PlanTerms } from "./PlanTerms";
import { PurchaseStatusSection } from "./PurchaseStatusSection";
import { StepFrame, StepProgressSection, useFrameBottom } from "./StepFrame";
import { TRY_AGAIN } from "../../../../lib/copy";

export type SubscriptionViewProps = {
  name: string;
  /** The Space's chosen icon, or null for none: its name's first letter is drawn instead. */
  icon: SpaceIconLook | null;
  /** "3 chats · 2 invited", or "All chats" with Select All. */
  summary: string;
  /** The plan Subscribe buys, with the store's price. */
  plan: r<PlanOffer>;
  /** The chosen plan has no seat for everyone invited: what to say and the plan to switch to; null when it fits. */
  seats: { note: string; fits: r<PlanOffer>; onSwitch: () => void } | null;
  /** Not now: leaves the flow without a Space. */
  onNotNow: () => void;
  /** Compare plans: All Plans, where another can be chosen. */
  onPlans: () => void;
  onSubscribe: () => void;
  subscribing: boolean;
  /** Creating the Space went past its budget (C131): the reason and the way on replace the wait. */
  stuck: SubscribeStuck | null;
  /** Subscribe has what it needs: a signed-in account, a name and chats. */
  canSubscribe: boolean;
  /** The last try's answer, or "". */
  status: string;
  /** Restore purchase, in the bar's overflow menu (C137). */
  onRestore: () => void;
  /** What the person is waiting on, or what a restore found, or "". */
  note: string;
  legal: LegalPage | null;
  onLegal: (page: LegalPage) => void;
};

/** The bottom action's label: the try that is running, the way on after a stuck one, or Subscribe with the price. */
function actionLabel(props: r<SubscriptionViewProps>): string {
  if (props.subscribing) return "Subscribing…";
  return props.stuck === null ? subscribeLabel(props.plan) : TRY_AGAIN;
}

/** When the chosen plan is too small for who was invited: the reason, and the plan that fits as one tap. */
function SeatsSection(props: r<{ seats: SubscriptionViewProps["seats"] }>) {
  if (props.seats === null) return null;
  return (
    <FormSection>
      <FormRow
        title={props.seats.note}
        leading={<IconTile icon="people" tone="tint" />}
      />
      <FormRow
        tone="tint"
        title={`Choose ${props.seats.fits.name}`}
        onPress={props.seats.onSwitch}
      />
    </FormSection>
  );
}

/** The room between the terms line and the button under it, as `BottomAction` stacks them. */
const TERMS_GAP = 8;

/** The Space the plan is for: its icon, name and chats. */
function SpaceRow(props: r<SubscriptionViewProps>) {
  return (
    <FormRow
      title={props.name}
      subtitle={props.summary}
      leading={
        <SpaceIcon
          look={props.icon}
          name={props.name}
          size={40}
          shape={{ role: "space" }}
        />
      }
    />
  );
}

/**
 * Step 4, the plan page (C137, the business's most important page): the plan's icon, name and store price, what
 * it includes as bullets, a warning when it has no seat for who was invited, the Space it is for, Compare plans,
 * the renewal terms and the legal links. Subscribe, with the price on it, is the bottom action; Not now and the
 * overflow menu (Restore purchase) are the bar's. Nothing is preselected that the person did not choose but the
 * plan that fits who they invited, and the price is the store's own. On Android the renewal terms and the legal
 * links sit in the action area right above Subscribe (M3 Expressive's terms line), and Compare plans comes right
 * after what the plan includes, before the Space, so it shows above the terms at first view (DR-13); on iOS the
 * terms and links end the form and Compare plans follows the Space.
 */
export function SubscriptionView(props: r<SubscriptionViewProps>) {
  const theme = useTheme();
  const android = theme.platform === "android";
  const [termsHeight, setTermsHeight] = useState(0);
  const bottom = useFrameBottom() + (android ? termsHeight + TERMS_GAP : 0);
  const note = renewalNote(props.plan, theme.platform);
  return (
    <StepFrame
      grouped
      trailing={{ label: "Not now", onPress: props.onNotNow }}
      menu={[{ label: "Restore purchase", onPress: props.onRestore }]}
      primary={{
        label: actionLabel(props),
        onPress: props.onSubscribe,
        disabled: props.subscribing || !props.canSubscribe,
      }}
      {...(android
        ? {
            terms: (
              <PlanTerms
                note={note}
                legal={props.legal}
                onLegal={props.onLegal}
                onHeight={setTermsHeight}
              />
            ),
          }
        : {})}
    >
      <FormScreen grouped bottomInset={bottom}>
        <StepProgressSection step="plan" />
        <FormPlain>
          <PlanHero offer={props.plan} spaceName={props.name} />
        </FormPlain>
        <SeatsSection seats={props.seats} />
        {android ? (
          <>
            <FormSection>
              <FormNavRow tint title="Compare plans" onPress={props.onPlans} />
            </FormSection>
            <FormSection>
              <SpaceRow {...props} />
            </FormSection>
          </>
        ) : (
          <FormSection footer={note}>
            <SpaceRow {...props} />
            <FormNavRow tint title="Compare plans" onPress={props.onPlans} />
          </FormSection>
        )}
        <PurchaseStatusSection
          subscribing={props.subscribing}
          stuck={props.stuck}
          note={props.note}
          status={props.status}
        />
        {!android && (
          <FormPlain>
            <LegalLinks legal={props.legal} onLegal={props.onLegal} />
          </FormPlain>
        )}
      </FormScreen>
    </StepFrame>
  );
}
