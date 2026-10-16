import { ScrollView, View } from "react-native";
import { Avatar } from "../../../../ui/components/Avatar";
import { PlanCard } from "../../../../ui/components/PlanCard";
import { SecondaryButton } from "../../../../ui/components/SecondaryButton";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import {
  billingNote,
  periodText,
  PRICE,
  SPACE_PLAN_FEATURES,
} from "../../plans";
import { StepFrame, StepHeading, useFrameInsets } from "./StepFrame";

export type SubscriptionViewProps = {
  name: string;
  /** "3 chats", or "All chats" with Select All. */
  chats: string;
  onBack: () => void;
  /** Not now, and See all plans, both go to All Plans. */
  onPlans: () => void;
  onSubscribe: () => void;
  subscribing: boolean;
  /** Subscribe has what it needs: a signed-in account, a name and chats. */
  canSubscribe: boolean;
  /** The last try's answer, or "". */
  status: string;
  onRestore: () => void;
  /** What the person is waiting on, or what a restore found, or "". */
  note: string;
};

/** Step 4's subtitle: "Your new Space · 3 chats". */
function spaceSummary(chats: string): string {
  return `Your new Space · ${chats}`;
}

/** The new Space's icon, name and what it holds. */
function SpaceHeader(props: r<Pick<SubscriptionViewProps, "name" | "chats">>) {
  const theme = useTheme();
  return (
    <View
      style={{
        alignItems: "center",
        marginTop: theme.space.lg,
        paddingHorizontal: theme.space.xl,
      }}
    >
      <Avatar name={props.name} seed={props.name} size={56} />
      <View style={{ marginTop: theme.space.md }}>
        <Text role="title" center header>
          {props.name}
        </Text>
      </View>
      <Text role="callout" color="labelSecondary" center>
        {spaceSummary(props.chats)}
      </Text>
    </View>
  );
}

/** The billing note, what the person is waiting on or a restore found, and the last try's answer. */
function FinePrint(props: r<Pick<SubscriptionViewProps, "note" | "status">>) {
  const theme = useTheme();
  return (
    <View style={{ marginHorizontal: theme.space.xxxl, gap: theme.space.sm }}>
      <Text role="caption" color="labelSecondary" center>
        {billingNote(theme.platform)}
      </Text>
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
    </View>
  );
}

/**
 * Step 4: the Space's header, its plan (prices and limits are placeholders
 * until the owner sets them, C129; Subscribe buys through the store), and the
 * ways to see other plans, restore a purchase or skip for now.
 */
export function SubscriptionView(props: r<SubscriptionViewProps>) {
  const theme = useTheme();
  const inset = useFrameInsets("text");
  return (
    <StepFrame
      title="Your Space"
      leading={{ label: "Back", icon: "back", onPress: props.onBack }}
      trailing={{
        label: "Not now",
        text: "Not now",
        glass: true,
        onPress: props.onPlans,
      }}
      primary={{
        label: props.subscribing ? "Subscribing…" : "Subscribe",
        onPress: props.onSubscribe,
        disabled: props.subscribing || !props.canSubscribe,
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
        }}
      >
        <StepHeading title="Your Space" step="plan" />
        <SpaceHeader name={props.name} chats={props.chats} />
        <PlanCard
          name="Space"
          price={PRICE}
          period={periodText("monthly")}
          features={SPACE_PLAN_FEATURES}
          layout={{
            marginTop: theme.space.lg,
            marginHorizontal: theme.space.lg,
          }}
        />
        <View style={{ alignItems: "center" }}>
          <SecondaryButton
            variant="text"
            label="See all plans"
            onPress={props.onPlans}
          />
        </View>
        <FinePrint note={props.note} status={props.status} />
      </ScrollView>
    </StepFrame>
  );
}
