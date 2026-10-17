import { Stack } from "expo-router";
import { ScrollView, View } from "react-native";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import {
  creditsText,
  firstRunNotice,
  GIFT_CAPTION,
  GIFT_HEADING,
  giftBody,
  giftLabel,
  showsNotice,
} from "../../gift";
import type { SpaceGift } from "../../../sync/usage-status";
import { GiftArt } from "./GiftArt";
import { StepFrame, useFrameBottom } from "./StepFrame";

export type GiftViewProps = {
  gift: r<SpaceGift>;
  /** The count shown so far while it rises to the gift; the gift itself once it has risen. */
  shown: number;
  /** The first Space of the first run: the owner's notice is the words, and Got it the button. */
  firstRun: boolean;
  /** Ends the flow at Chats. */
  onContinue: () => void;
};

/**
 * The count of the gift, and what it counts. A screen reader hears the whole gift, never the numbers rising: the
 * count is no live region, and the screen announces the total once when it is reached (`useAnnounceGift`).
 */
function Count(props: r<{ credits: number; shown: number }>) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={giftLabel(props.credits)}
      accessibilityLiveRegion="none"
      style={{ alignItems: "center", marginTop: theme.space.xl }}
    >
      <Text role="largeTitle" center>
        {creditsText(props.shown)}
      </Text>
      <Text role="callout" color="mutedForeground" center>
        {GIFT_CAPTION}
      </Text>
    </View>
  );
}

/** The words under the count: the first run's notice, the gift in short, or why there is no count. */
function Words(props: r<Pick<GiftViewProps, "gift" | "firstRun">>) {
  const theme = useTheme();
  const { gift } = props;
  if (gift.kind === "reading") return null;
  const body =
    gift.kind === "failed"
      ? "We could not read your gift just now. It is on your Space, and Settings shows its usage."
      : gift.kind === "none"
        ? "Its usage and sync status are in Settings."
        : showsNotice(props.firstRun, gift)
          ? firstRunNotice(gift.credits)
          : giftBody();
  return (
    <View style={{ marginTop: theme.space.xxl, gap: theme.space.sm }}>
      <Text role="title" center header>
        {gift.kind === "gift" ? GIFT_HEADING : "Your Space is ready"}
      </Text>
      <Text role="body" color="mutedForeground">
        {body}
      </Text>
    </View>
  );
}

/**
 * The page after a new Space's purchase (C134): a picture, the gift as a
 * count that rises to 10,000 credits for each seat, and what the gift is for.
 * In the first run the words are the owner's notice about monthly usage and
 * the button is Got it; otherwise it is the gift in short and Continue.
 */
export function GiftView(props: r<GiftViewProps>) {
  const theme = useTheme();
  const bottom = useFrameBottom();
  const { gift } = props;
  const notice = showsNotice(props.firstRun, gift);
  return (
    <StepFrame
      primary={{
        label: notice ? "Got it" : "Continue",
        onPress: props.onContinue,
        disabled: gift.kind === "reading",
      }}
    >
      {/* The Space is made and the steps behind this page are done: the only way on is the button. */}
      <Stack.Screen
        options={{ headerBackVisible: false, gestureEnabled: false }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: theme.space.xl,
          paddingTop: theme.space.sm,
          paddingBottom: bottom,
        }}
      >
        <View {...HIDDEN} style={{ marginTop: theme.space.lg }}>
          <GiftArt />
        </View>
        {gift.kind === "gift" && (
          <Count credits={gift.credits} shown={props.shown} />
        )}
        {gift.kind === "reading" && (
          <ActivityLabel
            label="Reading your gift…"
            layout={{ marginTop: theme.space.xl }}
          />
        )}
        <Words gift={gift} firstRun={props.firstRun} />
      </ScrollView>
    </StepFrame>
  );
}
