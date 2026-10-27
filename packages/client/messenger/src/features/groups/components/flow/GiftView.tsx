import { FlowPage, Spinner, Stack, Text } from "../../../../ui";
import { reading } from "../../../../lib/copy";
import { tieEnd } from "../../../../lib/tie";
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

/** The words under the picture: a title and a body, or, with the gift, the owner's notice alone. */
type GiftWords = { title?: string; body: readonly string[] };

/** The words under the count: the owner's notice, or why there is no count. */
function wordsOf(gift: r<SpaceGift>): GiftWords {
  switch (gift.kind) {
    case "reading":
      return { body: [] };
    case "failed":
      return {
        title: "Your Space is ready.",
        body: [
          "We could not read your gift just now. It is on your Space, and Settings shows its usage.",
        ],
      };
    case "none":
      return {
        title: "Your Space is ready.",
        body: ["Its usage and sync status are in Settings."],
      };
    case "gift":
      return { body: giftNotice(gift.credits) };
  }
}

/**
 * The words, centred with the picture and the count above them, so the page keeps one axis (AD1-23): the notice
 * under the number, or, when there is no number, a title and a body in `EmptyState`'s roles (AD1-13).
 */
function Words(props: r<{ gift: r<SpaceGift> }>) {
  const { title, body } = wordsOf(props.gift);
  if (title === undefined && body.length === 0) return null;
  return (
    <Stack gap="item" align="center">
      {title === undefined ? null : (
        <Text textStyle="heading" align="center" heading>
          {title}
        </Text>
      )}
      {body.map((paragraph: string) => (
        <Text
          key={paragraph}
          textStyle="body"
          {...(title === undefined ? {} : { tone: "secondary" as const })}
          align="center"
        >
          {/* The last two words are tied, so the paragraph never ends on "cost." alone (AD3-6). */}
          {tieEnd(paragraph)}
        </Text>
      ))}
    </Stack>
  );
}

/**
 * The page after a new Space's purchase (C134), one page for every Space
 * (C137): the title "Your Gift" in the standard large title (R3-09, R3-11,
 * AD0-91), a picture, the gift as one big number that rises to it, and the
 * owner's notice (R3-10), all on one centred axis. The Space is made, so the
 * route has no way back (the flow's stack, `back: false`): Got it is the way on.
 */
export function GiftView(props: r<GiftViewProps>) {
  const { gift } = props;
  return (
    <FlowPage
      title="Your Gift"
      illustration={<GiftArt />}
      action={{
        primary: {
          label: "Got it",
          onPress: props.onContinue,
          disabled: gift.kind === "reading",
        },
      }}
    >
      {/* The number and its unit are one block, the explanation another, a page `section` apart (AD3-6, as the picture is from the number). */}
      <Stack gap="section">
        {gift.kind === "gift" ? (
          <Count credits={gift.credits} shown={props.shown} />
        ) : null}
        {gift.kind === "reading" ? (
          <Spinner label={reading("your gift")} />
        ) : null}
        <Words gift={gift} />
      </Stack>
    </FlowPage>
  );
}
