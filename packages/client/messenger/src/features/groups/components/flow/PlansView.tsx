import { ScrollView, View } from "react-native";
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
import { StepFrame, useFrameInsets } from "./StepFrame";

export type PlansViewProps = {
  period: Period;
  onPeriod: (period: Period) => void;
  plan: PlanKey;
  onPlan: (plan: PlanKey) => void;
  onBack: () => void;
  onContinue: () => void;
  subscribing: boolean;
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
        <Text role="caption" color="labelSecondary" center>
          {LEGAL_TEXT[props.legal]}
        </Text>
      )}
    </View>
  );
}

/**
 * All Plans: a monthly or yearly period and two plans, one chosen. Prices and
 * limits are placeholders until the owner sets them (C129); Continue buys the
 * chosen plan and period through the store. Terms and Privacy sit at the very
 * bottom of the content.
 */
export function PlansView(props: r<PlansViewProps>) {
  const theme = useTheme();
  const platform = theme.platform;
  const inset = useFrameInsets("text");
  const chosen =
    PLANS.find((one: r<Plan>) => one.key === props.plan) ?? PLANS[0]!;
  return (
    <StepFrame
      title="All Plans"
      leading={{ label: "Back", icon: "back", onPress: props.onBack }}
      primary={{
        label: props.subscribing ? "Subscribing…" : continueLabel(chosen),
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
        contentContainerStyle={{
          paddingTop: inset.top,
          paddingBottom: inset.bottom,
          paddingHorizontal: theme.space.lg,
          gap: theme.space.md,
        }}
      >
        {theme.platform === "ios" && (
          <View style={{ paddingHorizontal: theme.space.xs }}>
            <Text role="largeTitle" header>
              All Plans
            </Text>
          </View>
        )}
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
        {props.note !== "" && (
          <Text role="caption" color="labelSecondary" center>
            {props.note}
          </Text>
        )}
        {props.status !== "" && (
          <Text role="callout" color="error" center>
            {props.status}
          </Text>
        )}
        <Legal legal={props.legal} onLegal={props.onLegal} />
      </ScrollView>
    </StepFrame>
  );
}
