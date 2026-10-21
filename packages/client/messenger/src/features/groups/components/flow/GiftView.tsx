import { FlowPage, Spinner, Stack, Text } from "../../../../ui";
import { reading } from "../../../../lib/copy";
import type { SpaceGift } from "../../../sync/usage-status";
import { creditsText, GIFT_CAPTION, giftLabel, giftNotice } from "../../gift";
import { GiftArt } from "./GiftArt";

export type GiftViewProps = {
  gift: r<SpaceGift>;
  /** The count shown so far while it rises to the gift; the gift itself once it has risen. */
  shown: number;
  /** Ends the flow at Chats. */
  onContinue: () => void;
};

/**
 * The gift as the page's one big number in `display`, with "credits" under
 * it (C137). A screen reader hears the whole gift as one element, never the
 * numbers rising; the screen announces the total once it is reached
 * (`useAnnounceGift`).
 */
function Count(props: r<{ credits: number; shown: number }>) {
  return (
    <Stack align="center" accessibilityLabel={giftLabel(props.credits)}>
      <Text textStyle="display" align="center">
        {creditsText(props.shown)}
      </Text>
      <Text textStyle="supporting" tone="secondary" align="center">
        {GIFT_CAPTION}
      </Text>
    </Stack>
  );
}

/** The words under the count: the owner's notice, or why there is no count. */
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

/**
 * The page after a new Space's purchase (C134), one page for every Space
 * (C137): the title "Welcome" in the standard large title (R3-09, R3-11), a
 * picture, the gift as one big number that rises to it, and the owner's
 * notice (R3-10). The Space is made, so the route has no way back (the
 * flow's stack, `back: false`): Got it is the way on.
 */
export function GiftView(props: r<GiftViewProps>) {
  const { gift } = props;
  return (
    <FlowPage
      title="Welcome"
      illustration={<GiftArt />}
      action={{
        primary: {
          label: "Got it",
          onPress: props.onContinue,
          disabled: gift.kind === "reading",
        },
      }}
    >
      {gift.kind === "gift" ? (
        <Count credits={gift.credits} shown={props.shown} />
      ) : null}
      {gift.kind === "reading" ? (
        <Spinner label={reading("your gift")} />
      ) : null}
      <Stack gap="item">
        {paragraphsOf(gift).map((paragraph: string) => (
          <Text key={paragraph} textStyle="body">
            {paragraph}
          </Text>
        ))}
      </Stack>
    </FlowPage>
  );
}
