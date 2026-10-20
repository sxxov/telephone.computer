import { Stack } from "expo-router";
import { ScrollView, View } from "react-native";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import { creditsText, GIFT_CAPTION, giftLabel, giftNotice } from "../../gift";
import type { SpaceGift } from "../../../sync/usage-status";
import { GiftArt } from "./GiftArt";
import { StepFrame, useFrameBottom } from "./StepFrame";
import { reading } from "../../../../lib/copy";

export type GiftViewProps = {
  gift: r<SpaceGift>;
  /** The count shown so far while it rises to the gift; the gift itself once it has risen. */
  shown: number;
  /** Ends the flow at Chats. */
  onContinue: () => void;
};

/**
 * The count of the gift as the page's large number, with "credits" under it (C137). A screen reader hears the whole
 * gift, never the numbers rising: the count is no live region, and the screen announces the total once when it is
 * reached (`useAnnounceGift`).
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
      <Text role="display" center>
        {creditsText(props.shown)}
      </Text>
      <Text role="callout" color="mutedForeground" center>
        {GIFT_CAPTION}
      </Text>
    </View>
  );
}

/** The paragraphs under the count: the owner's notice, or why there is no count. */
function paragraphsOf(gift: r<SpaceGift>): readonly string[] {
  switch (gift.kind) {
    case "reading":
      return [];
    case "failed":
      return [
        "Your Space is ready.",
        "We could not read your gift just now. It is on your Space, and Settings shows its usage.",
      ];
    case "none":
      return [
        "Your Space is ready.",
        "Its usage and sync status are in Settings.",
      ];
    case "gift":
      return giftNotice(gift.credits);
  }
}

/** The words under the count, without a heading, one paragraph to a block (C137); the first, one sentence, in bold. */
function Words(props: r<Pick<GiftViewProps, "gift">>) {
  const theme = useTheme();
  const paragraphs = paragraphsOf(props.gift);
  if (paragraphs.length === 0) return null;
  return (
    <View style={{ marginTop: theme.space.xxl, gap: theme.space.md }}>
      {paragraphs.map((paragraph: string, index: number) => (
        // The first sentence leads in bold, in the primary label (DR-17, `eaed8e51`).
        <Text
          key={paragraph}
          role="body"
          strong={index === 0}
          color={index === 0 ? "foreground" : "mutedForeground"}
        >
          {paragraph}
        </Text>
      ))}
    </View>
  );
}

/**
 * The page after a new Space's purchase (C134): a picture, the gift as a
 * large count that rises to 10,000 credits for each seat, and the owner's
 * notice about monthly usage under it. It is one page for every Space, the
 * first or a later one (C137).
 */
export function GiftView(props: r<GiftViewProps>) {
  const theme = useTheme();
  const bottom = useFrameBottom();
  const { gift } = props;
  return (
    <StepFrame
      primary={{
        label: "Got it",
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
            label={reading("your gift")}
            layout={{ marginTop: theme.space.xl }}
          />
        )}
        <Words gift={gift} />
      </ScrollView>
    </StepFrame>
  );
}
