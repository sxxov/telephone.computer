import { useMemo, type ReactNode } from "react";
import { Pressable, View, type AccessibilityActionEvent } from "react-native";
import { haptic } from "../../../lib/platform/haptic";
import type { Theme, TokenName } from "../../../ui/theme/theme";
import { cornerStyle } from "../../../ui/theme/radius";
import { useTheme } from "../../../ui/theme/useTheme";
import type { PhotoFrame } from "../../media/components/MessageMedia";
import { sparkleRoom, type BubbleView, type Room } from "../bubble-view";
import { BUBBLE_WIDTH, PHOTO_INSET, photoCorners } from "../bubbles";
import {
  linkLabel,
  linksOf,
  messageParts,
  type LinkTarget,
  type TextPart,
} from "../message-links";
import { openLink } from "../open-link";
import { Meta, NameLine, QuoteBox } from "./BubbleParts";
import { MessageText } from "./MessageText";

/** The bubble's padding, 9 by 13; a photo bubble's header and caption keep the same distance from the edge. */
const PAD_V = 9;
const PAD_H = 13;
const PHOTO_PAD_H = PAD_H - PHOTO_INSET;
const PHOTO_PAD_V = PAD_V - PHOTO_INSET;
/** The room a sparkle keeps on the line it shares, and its place: on the name line's middle. */
const SPARKLE_ROOM = 30;
const SPARKLE_TOP = PAD_V + 2;
/** On a photo with no header the sparkle sits in a pill this far in from the photo's corner. */
const SPARKLE_ON_PHOTO = PHOTO_INSET + 6;

export type BubbleProps = {
  view: BubbleView;
  /** The attachment's view, given the frame it fills; null for a message without one. */
  media: ((frame: r<PhotoFrame>) => ReactNode) | null;
  /** The memory sparkle, drawn at the bubble's top-right; null when the message has none. */
  sparkle: ReactNode;
  /**
   * A long press asks for the message's options (Android's selection mode; on
   * iOS the system's context menu owns the long press); a send not yet in the
   * chat has none.
   */
  onLongPress?: () => void;
  /**
   * The bubble's width in points (`bubbleBudget`): at most this wide, or this
   * wide for a photo. For a bubble drawn inside a native view, which sizes to
   * its content and so has no parent width for a percentage; otherwise the
   * bubble takes 78% of its row.
   */
  width?: number;
  /**
   * The bubble is the top of its inline group (C137), which is as wide as a
   * bubble may be: it takes up to the group's whole width, on the group's
   * own surface.
   */
  grouped?: boolean;
  /**
   * The reply sheet is up for this message, which the timeline holds just over
   * the sheet (DR-17): it floats, lifted off the page by a soft shadow (M3's
   * level 2 on Android), and a tap on it (`onPress`) shrinks the sheet back.
   */
  lifted?: boolean;
  onPress?: () => void;
};

/** A tap on the floating message, which shrinks the reply sheet; nothing on any other bubble. */
function tapOf(onPress: (() => void) | undefined) {
  if (onPress === undefined) return {};
  return { onPress, accessibilityHint: "Hides the reply suggestions" };
}

/** The lifted bubble's shadow: iOS's soft drop shadow, Android's level 2 elevation (3 dp); none unless lifted. */
function liftStyle(theme: r<Theme>, lifted: boolean) {
  if (!lifted) return null;
  if (theme.platform === "android") return { elevation: 3 };
  return {
    shadowColor: theme.tokens.scrim,
    shadowOpacity: 1,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  };
}

function inkOf(view: r<BubbleView>): TokenName {
  if (view.removed) return "mutedForeground";
  return view.mine ? "bubbleOutForeground" : "bubbleInForeground";
}

/** A message's words as pieces (links among them), and what a tap or long press on a link does. */
type Words = {
  parts: readonly TextPart[];
  onOpen: (target: r<LinkTarget>) => void;
  onLongPress: (() => void) | undefined;
};

/** The text and the time, the time at the bottom-right whatever the text's length. */
function TextRow(
  props: r<{ view: BubbleView; room: Room; words: Words | null }>,
) {
  const { view, words } = props;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "flex-end",
        gap: 8,
        paddingRight: props.room === "text" ? SPARKLE_ROOM : 0,
      }}
    >
      {words !== null && (
        <View style={{ flexShrink: 1, flexGrow: 1 }}>
          <MessageText
            parts={words.parts}
            color={inkOf(view)}
            onOpen={words.onOpen}
            {...(words.onLongPress === undefined
              ? {}
              : { onLongPress: words.onLongPress })}
          />
        </View>
      )}
      <Meta view={view} />
    </View>
  );
}

/** What sits above the text or photo: the sender's name and the quote. */
function Header(props: r<{ view: BubbleView; room: Room }>) {
  const { view } = props;
  return (
    <>
      {view.name !== null && (
        <View
          style={{ paddingRight: props.room === "name" ? SPARKLE_ROOM : 0 }}
        >
          <NameLine name={view.name} />
        </View>
      )}
      {view.quote !== null && (
        <View
          style={{
            marginTop: view.name === null ? 0 : 4,
            marginBottom: 6,
            paddingRight: props.room === "quote" ? SPARKLE_ROOM : 0,
          }}
        >
          <QuoteBox quote={view.quote} />
        </View>
      )}
    </>
  );
}

type BodyProps = {
  view: BubbleView;
  media: BubbleProps["media"];
  room: Room;
  words: Words | null;
};

/** A photo bubble: the header and caption inside, the photo between at the bubble's width. */
function PhotoBody(props: r<BodyProps>) {
  const { view } = props;
  const header = view.name !== null || view.quote !== null;
  const caption = view.text !== null;
  const frame: PhotoFrame = {
    corners: photoCorners(view.corners, { above: header, below: caption }),
    pill: caption ? null : view.time,
  };
  return (
    <>
      {header && (
        <View
          style={{
            paddingHorizontal: PHOTO_PAD_H,
            paddingTop: PHOTO_PAD_V,
            paddingBottom: 5,
          }}
        >
          <Header view={view} room={props.room} />
        </View>
      )}
      {props.media?.(frame)}
      {caption && (
        <View
          style={{
            paddingHorizontal: PHOTO_PAD_H,
            paddingTop: 6,
            paddingBottom: PHOTO_PAD_V,
          }}
        >
          <TextRow view={view} room="none" words={props.words} />
        </View>
      )}
    </>
  );
}

/** A text bubble, with a named attachment (a file, a voice message) above its text if it has one. */
function TextBody(props: r<BodyProps>) {
  const { view } = props;
  return (
    <>
      <Header view={view} room={props.room} />
      {props.media?.({ corners: view.corners, pill: null })}
      <TextRow view={view} room={props.room} words={props.words} />
    </>
  );
}

/** The sparkle at the bubble's top-right; on a bare photo, in a dark pill on the photo. */
function SparkleSlot(
  props: r<{ view: BubbleView; room: Room; children: ReactNode }>,
) {
  const theme = useTheme();
  const onPhoto = props.room === "none";
  return (
    <View
      style={
        onPhoto
          ? {
              position: "absolute",
              top: SPARKLE_ON_PHOTO,
              right: SPARKLE_ON_PHOTO,
              padding: 4,
              borderRadius: 11,
              backgroundColor: theme.tokens.mediaScrim,
            }
          : { position: "absolute", top: SPARKLE_TOP, right: PAD_H }
      }
    >
      {props.children}
    </View>
  );
}

/** The name of the screen-reader action that asks for the message's options. */
const OPTIONS_ACTION = "longpress";
/** The names of the screen-reader actions that open the message's links: "link-0", "link-1". */
const LINK_ACTION = /^link-(\d+)$/u;

type Link = Extract<TextPart, { kind: "link" }>;

/** What a long press does: the haptic on Android (iOS's context menu gives its own), then the options. */
function longPressOf(
  onLongPress: (() => void) | undefined,
  platform: "ios" | "android",
): (() => void) | undefined {
  if (onLongPress === undefined) return undefined;
  return () => {
    if (platform === "android") void haptic.longPress();
    onLongPress();
  };
}

/**
 * A message's words as pieces, links among them. A removed message's text is
 * the notice, not the message, so it has no links.
 */
function partsOf(
  view: r<Pick<BubbleView, "text" | "removed" | "sentAt">>,
): readonly TextPart[] | null {
  if (view.text === null) return null;
  return view.removed
    ? [{ kind: "text", text: view.text }]
    : messageParts(view.text, view.sentAt);
}

/**
 * The bubble reads as one element to a screen reader, so its links and its
 * options are actions of that element, which the reader lists and runs.
 */
function accessibilityOf(
  links: readonly r<Link>[],
  words: r<Words> | null,
  onLongPress: (() => void) | undefined,
) {
  const actions = [
    ...(onLongPress === undefined
      ? []
      : [{ name: OPTIONS_ACTION, label: "Message options" }]),
    ...links.map((link: r<Link>, index: number) => ({
      name: `link-${String(index)}`,
      label: linkLabel(link),
    })),
  ];
  if (actions.length === 0) return {};
  return {
    accessibilityActions: actions,
    onAccessibilityAction: (event: r<AccessibilityActionEvent>) => {
      const name = event.nativeEvent.actionName;
      if (name === OPTIONS_ACTION) {
        onLongPress?.();
        return;
      }
      const index = LINK_ACTION.exec(name)?.[1];
      const link = index === undefined ? undefined : links[Number(index)];
      if (link !== undefined) words?.onOpen(link.target);
    },
  };
}

/**
 * One message's bubble: incoming white (the Material container on Android),
 * the user's own in the tint. Corners are 18 outside and 6 where it touches
 * its neighbour; a photo is inset 3 with concentric corners and carries the
 * time in a pill; the memory sparkle sits inside at the top-right. A long press
 * asks for the message's options where the bubble is given a handler, with a
 * haptic on Android. Links, phone numbers, email addresses and dates in the
 * text are tappable. The whole bubble reads as one element to a screen reader,
 * with the options and the links as actions; the sparkle stays its own button
 * over it.
 */
export function Bubble(props: r<BubbleProps>) {
  const theme = useTheme();
  const { view } = props;
  const photo = view.photo && props.media !== null;
  const room = sparkleRoom(view, props.sparkle !== null);
  const Body = photo ? PhotoBody : TextBody;
  const longPress = longPressOf(props.onLongPress, theme.platform);
  // The text is read for links when it changes, not each time the row draws.
  const parts = useMemo(
    () => partsOf(view),
    [view.text, view.removed, view.sentAt],
  );
  const words: Words | null =
    parts === null
      ? null
      : {
          parts,
          onOpen: (target: r<LinkTarget>) =>
            void openLink(target, theme.platform),
          onLongPress: longPress,
        };
  const most = props.grouped === true ? "100%" : BUBBLE_WIDTH;
  return (
    <View
      style={
        photo
          ? { width: props.width ?? most }
          : { maxWidth: props.width ?? most }
      }
    >
      <Pressable
        accessible
        accessibilityLabel={view.label}
        {...accessibilityOf(
          linksOf(words?.parts ?? []),
          words,
          props.onLongPress,
        )}
        {...(longPress === undefined ? {} : { onLongPress: longPress })}
        {...tapOf(props.onPress)}
        style={[
          {
            backgroundColor: view.mine
              ? theme.tokens.bubbleOut
              : theme.tokens.bubbleIn,
          },
          photo
            ? { padding: PHOTO_INSET }
            : { paddingHorizontal: PAD_H, paddingVertical: PAD_V },
          cornerStyle(view.corners),
          liftStyle(theme, props.lifted === true),
        ]}
      >
        <Body view={view} media={props.media} room={room} words={words} />
      </Pressable>
      {props.sparkle !== null && (
        <SparkleSlot view={view} room={room}>
          {props.sparkle}
        </SparkleSlot>
      )}
    </View>
  );
}
