import { ScrollView, View } from "react-native";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { PlanCard } from "../../../../ui/components/PlanCard";
import { SecondaryButton } from "../../../../ui/components/SecondaryButton";
import { SegmentedControl } from "../../../../ui/components/SegmentedControl";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import {
  billingText,
  continueLabel,
  periodText,
  PERIODS,
  PLANS,
  PRICE,
  YEARLY_SAVING,
  type Period,
  type Plan,
  type PlanKey,
} from "../../plans";
import type { SubscribeStuck } from "../../hooks/useSubscribe";
import { StepFrame, useFrameBottom } from "./StepFrame";

export type PlansViewProps = {
  period: Period;
  onPeriod: (period: Period) => void;
  plan: PlanKey;
  onPlan: (plan: PlanKey) => void;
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
};

const LEGAL_TEXT = {
  terms: "The Terms of Service will be available at launch.",
  privacy: "The Privacy Policy will be available at launch.",
} as const;

function Legal(props: r<Pick<PlansViewProps, "legal" | "onLegal">>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center", marginTop: theme.space.lg }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <SecondaryButton
          variant="text"
          label="Terms of Service"
          onPress={() => props.onLegal("terms")}
        />
        <SecondaryButton
          variant="text"
          label="Privacy Policy"
          onPress={() => props.onLegal("privacy")}
        />
      </View>
      {props.legal !== null && (
        <Text role="caption" color="mutedForeground" center>
          {LEGAL_TEXT[props.legal]}
        </Text>
      )}
    </View>
  );
}

/** The bottom action's label: the try that is running, the way on after a stuck one, or Continue with the plan. */
function continueText(props: r<PlansViewProps>, chosen: r<Plan>): string {
  if (props.subscribing) return "Subscribing…";
  return props.stuck === null ? continueLabel(chosen) : "Try again";
}

/**
 * All Plans under the native large title: a monthly or yearly period and two
 * plans, one chosen. Prices and limits are placeholders until the owner sets
 * them (C129); Continue buys the chosen plan and period through the store.
 * Terms and Privacy sit at the very bottom of the content.
 */
export function PlansView(props: r<PlansViewProps>) {
  const theme = useTheme();
  const bottom = useFrameBottom("text");
  const chosen =
    PLANS.find((one: r<Plan>) => one.key === props.plan) ?? PLANS[0]!;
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
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: theme.space.lg,
          paddingBottom: bottom,
          paddingHorizontal: theme.space.lg,
          gap: theme.space.md,
        }}
      >
        <SegmentedControl
          label="Billing period"
          options={PERIODS}
          selected={props.period}
          onSelect={(key: string) => {
            const picked = PERIODS.find((one) => one.key === key);
            if (picked !== undefined) props.onPeriod(picked.key);
          }}
        />
        {PLANS.map((one: r<Plan>) => (
          <PlanCard
            key={one.key}
            size="compact"
            name={one.name}
            price={PRICE}
            period={periodText(props.period)}
            billing={billingText(props.period)}
            {...(props.period === "yearly" ? { badge: YEARLY_SAVING } : {})}
            features={one.features}
            choice={{
              selected: one.key === props.plan,
              onSelect: () => props.onPlan(one.key),
            }}
          />
        ))}
        {props.subscribing && props.stuck === null && (
          <ActivityLabel label="Creating your Space…" />
        )}
        {props.note !== "" && (
          <Text role="caption" color="mutedForeground" center>
            {props.note}
          </Text>
        )}
        {props.status !== "" && (
          <Text role="callout" color="failure" center>
            {props.status}
          </Text>
        )}
        <Legal legal={props.legal} onLegal={props.onLegal} />
      </ScrollView>
    </StepFrame>
  );
}
