import {
  Button,
  Callout,
  FlowPage,
  FormBlock,
  FormRow,
  FormSection,
  Stack,
  Text,
} from "../../../../ui";
import { TRY_AGAIN } from "../../../../lib/copy";
import type { SpaceIconLook } from "../../icon";
import { subscribeLabel, type PlanOffer } from "../../plans";
import { stepOf } from "../../steps";
import type { SubscribeStuck } from "../../hooks/createHandlers";
import { LegalLinks, type LegalPage } from "./LegalLinks";
import { PlanCard } from "./PlanSections";
import { PurchaseStatus, showsPurchaseStatus } from "./PurchaseStatus";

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
  /** Skip: leaves the flow without a Space. */
  onNotNow: () => void;
  /** See all plans: All Plans, where another can be chosen. */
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
  /** The renewal terms beside the purchase: the price and period, the store, that it renews, where to cancel. */
  renewal: string;
  legal: LegalPage | null;
  onLegal: (page: LegalPage) => void;
};

/** The bottom action's label: the try that is running, the way on after a stuck one, or Subscribe with the price. */
function actionLabel(props: r<SubscriptionViewProps>): string {
  if (props.subscribing) return "Subscribing…";
  return props.stuck === null ? subscribeLabel(props.plan) : TRY_AGAIN;
}

/** When the chosen plan is too small for who was invited: the reason as a warning, and the plan that fits as one tap. */
function SeatsCallout(
  props: r<{ seats: NonNullable<SubscriptionViewProps["seats"]> }>,
) {
  return (
    <Callout
      tone="warning"
      body={props.seats.note}
      action={{
        label: `Choose ${props.seats.fits.name}`,
        onPress: props.seats.onSwitch,
      }}
    />
  );
}

/** The only key of the bar's overflow menu. */
const RESTORE = "restore";

/**
 * Step 4, Your Space (C137, the business's most important page), the same blocks in the same order on both
 * platforms (§0 R-12), as one flow page of native blocks, so every block keeps the page's one margin and one left
 * edge (AD0-70, AD1-6): the plan as a card with its icon, name, store price and what it includes (R3-49, R3-50,
 * R3-56); a warning when it has no seat for who was invited, with the plan that fits one tap away (§0 R-10); See
 * all plans, the secondary button on both platforms, which stretches to the card's width so that, from the large
 * text sizes, where a button takes its layout's width, it wraps its words instead of collapsing; what a try or a
 * restore came to; the renewal terms; the Space the plan is for, at the end of the page (R3-51); and the legal
 * links at the foot. Subscribe, with the price on it, is the one primary; Skip (the one word and place of every
 * flow page's decline, AD0-78) and the overflow menu (Restore purchase) are the bar's. Nothing is preselected that
 * the person did not choose but the plan that fits who they invited, and the price is the store's own.
 */
export function SubscriptionView(props: r<SubscriptionViewProps>) {
  return (
    <FlowPage
      title="Your Space"
      step={stepOf("plan")}
      form
      skip={{ onPress: props.onNotNow }}
      menu={{
        items: [{ key: RESTORE, label: "Restore purchase" }],
        onSelect: props.onRestore,
      }}
      action={{
        primary: {
          label: actionLabel(props),
          onPress: props.onSubscribe,
          disabled: props.subscribing || !props.canSubscribe,
        },
      }}
    >
      {/* The plan being bought, drawn as the chosen choice (AD0-79); choosing another is All Plans'. */}
      <FormBlock>
        <PlanCard offer={props.plan} selected onPress={props.onPlans} />
      </FormBlock>
      {props.seats === null ? null : (
        <FormBlock>
          <SeatsCallout seats={props.seats} />
        </FormBlock>
      )}
      <FormBlock>
        <Button
          label="See all plans"
          emphasis="secondary"
          onPress={props.onPlans}
          layout={{ align: "stretch" }}
        />
      </FormBlock>
      {showsPurchaseStatus(props) ? (
        <FormBlock>
          <Stack gap="item">
            <PurchaseStatus
              subscribing={props.subscribing}
              stuck={props.stuck}
              note={props.note}
              status={props.status}
            />
          </Stack>
        </FormBlock>
      ) : null}
      <FormBlock>
        <Text textStyle="caption" tone="secondary">
          {props.renewal}
        </Text>
      </FormBlock>
      <FormSection>
        <FormRow
          leading={{ kind: "space", name: props.name, look: props.icon }}
          title={props.name}
          subtitle={props.summary}
        />
      </FormSection>
      <FormBlock>
        <LegalLinks legal={props.legal} onLegal={props.onLegal} />
      </FormBlock>
    </FlowPage>
  );
}
