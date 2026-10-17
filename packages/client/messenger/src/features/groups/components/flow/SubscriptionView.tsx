import { ScrollView, View } from "react-native";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { PlanCard } from "../../../../ui/components/PlanCard";
import { SecondaryButton } from "../../../../ui/components/SecondaryButton";
import { SpaceIcon } from "../../../../ui/components/SpaceIcon";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { SpaceIconLook } from "../../icon";
import {
  billingNote,
  periodText,
  PRICE,
  SPACE_PLAN_FEATURES,
} from "../../plans";
import type { SubscribeStuck } from "../../hooks/useSubscribe";
import { StepFrame, StepHeading, useFrameBottom } from "./StepFrame";

export type SubscriptionViewProps = {
  name: string;
  /** The Space's chosen icon, or null for none: its name's first letter is drawn instead. */
  icon: SpaceIconLook | null;
  /** "3 chats", or "All chats" with Select All. */
  chats: string;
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

/** The Space's icon, name and what it holds. */
function SpaceHeader(
  props: r<Pick<SubscriptionViewProps, "name" | "icon" | "chats">>,
) {
  const theme = useTheme();
  return (
    <View
      style={{
        alignItems: "center",
        marginTop: theme.space.lg,
        paddingHorizontal: theme.space.xl,
      }}
    >
      <SpaceIcon look={props.icon} name={props.name} size={56} />
      <View style={{ marginTop: theme.space.md }}>
        <Text role="title" center header>
          {props.name}
        </Text>
      </View>
      <Text role="callout" color="mutedForeground" center>
        {`Your new Space · ${props.chats}`}
      </Text>
    </View>
  );
}

/**
 * What the screen says under the plan: the billing note; while the Space is
 * being made the system spinner, and past the budget the reason and the way
 * on in its place; what a restore found; and the last try's answer.
 */
function FinePrint(props: r<SubscriptionViewProps>) {
  const theme = useTheme();
  return (
    <View style={{ marginHorizontal: theme.space.xxxl, gap: theme.space.sm }}>
      <Text role="caption" color="mutedForeground" center>
        {billingNote(theme.platform)}
      </Text>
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
    </View>
  );
}

/** The bottom action's label: the try that is running, the way on after a stuck one, or Subscribe. */
function subscribeLabel(props: r<SubscriptionViewProps>): string {
  if (props.subscribing) return "Subscribing…";
  return props.stuck === null ? "Subscribe" : "Try again";
}

/**
 * Step 4: the Space's header with its chosen icon, its plan (prices and limits
 * are placeholders until the owner sets them, C129; Subscribe buys through the
 * store), and the ways to see other plans, restore a purchase or leave. Not now
 * is the bar's button and dismisses the flow.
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
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottom }}
      >
        <StepHeading step="plan" />
        <SpaceHeader name={props.name} icon={props.icon} chats={props.chats} />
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
        <FinePrint {...props} />
      </ScrollView>
    </StepFrame>
  );
}
