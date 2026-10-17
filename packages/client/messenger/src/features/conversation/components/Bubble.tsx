import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { ColorRole } from "../../../ui/theme/theme";
import { Text } from "../../../ui/components/Text";
import { cornerStyle } from "../../../ui/theme/radius";
import { useTheme } from "../../../ui/theme/useTheme";
import type { PhotoFrame } from "../../media/components/MessageMedia";
import { sparkleRoom, type BubbleView, type Room } from "../bubble-view";
import { BUBBLE_WIDTH, PHOTO_INSET, photoCorners } from "../bubbles";
import { Meta, NameLine, QuoteBox } from "./BubbleParts";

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
};

function inkOf(view: r<BubbleView>): ColorRole {
  if (view.removed) return "labelSecondary";
  return view.mine ? "onBubbleOut" : "onBubbleIn";
}

/** The text and the time, the time at the bottom-right whatever the text's length. */
function TextRow(props: r<{ view: BubbleView; room: Room }>) {
  const { view } = props;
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
      {view.text !== null && (
        <View style={{ flexShrink: 1, flexGrow: 1 }}>
          <Text role="body" color={inkOf(view)}>
            {view.text}
          </Text>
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
          <TextRow view={view} room="none" />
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
      <TextRow view={view} room={props.room} />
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
              backgroundColor: theme.colors.mediaScrim,
            }
          : { position: "absolute", top: SPARKLE_TOP, right: PAD_H }
      }
    >
      {props.children}
    </View>
  );
}

/**
 * One message's bubble: incoming white (the Material container on Android),
 * the user's own in the tint. Corners are 18 outside and 6 where it touches
 * its neighbour; a photo is inset 3 with concentric corners and carries the
 * time in a pill; the memory sparkle sits inside at the top-right. A long press
 * asks for the message's options where the bubble is given a handler. The whole
 * bubble reads as one element to a screen reader, with the options as an
 * action; the sparkle stays its own button over it.
 */
export function Bubble(props: r<BubbleProps>) {
  const theme = useTheme();
  const { view } = props;
  const photo = view.photo && props.media !== null;
  const room = sparkleRoom(view, props.sparkle !== null);
  const Body = photo ? PhotoBody : TextBody;
  return (
    <View
      style={
        photo
          ? { width: props.width ?? BUBBLE_WIDTH }
          : { maxWidth: props.width ?? BUBBLE_WIDTH }
      }
    >
      <Pressable
        accessible
        accessibilityLabel={view.label}
        {...(props.onLongPress === undefined
          ? {}
          : {
              accessibilityActions: [
                { name: "longpress", label: "Message options" },
              ],
              onAccessibilityAction: props.onLongPress,
              onLongPress: props.onLongPress,
            })}
        style={[
          {
            backgroundColor: view.mine
              ? theme.colors.bubbleOut
              : theme.colors.bubbleIn,
          },
          photo
            ? { padding: PHOTO_INSET }
            : { paddingHorizontal: PAD_H, paddingVertical: PAD_V },
          cornerStyle(view.corners),
        ]}
      >
        <Body view={view} media={props.media} room={room} />
      </Pressable>
      {props.sparkle !== null && (
        <SparkleSlot view={view} room={room}>
          {props.sparkle}
        </SparkleSlot>
      )}
    </View>
  );
}
