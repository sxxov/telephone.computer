import { useEffect, useRef, type ReactNode } from "react";
import {
  Animated,
  Pressable,
  View,
  type AccessibilityActionEvent,
  type ColorValue,
  type DimensionValue,
} from "react-native";
import { haptic } from "../../../lib/platform/haptic";
import {
  resolveSurface,
  SurfaceContext,
} from "../../primitives/surfaceContext";
import { MOTION_ROLES } from "../../theme/motion";
import { CONVERSATION } from "../../theme/conversation";
import { cornerStyle } from "../../theme/radius";
import { useTheme } from "../../theme/useTheme";
import { Meta, NameLine, QuoteBox, RemovedNotice } from "./BubbleParts";
import { useLineGrowth } from "./lineGrowth";
import { useSparkleLine } from "./Sparkle";
import {
  photoCorners,
  sparkleRoom,
  type BubbleView,
  type PhotoFrame,
  type SparkleRoom,
} from "./bubbleTypes";

const { bubble } = CONVERSATION;

/** Something a screen reader can do with the bubble besides reading it: its options, a link in it. */
export type BubbleAction = { name: string; label: string };

export type BubbleProps = {
  view: BubbleView;
  /**
   * The message's words (links among them), drawn with the time on the last
   * line, given what a long press on a link does (the bubble's own long press,
   * where the bubble has one); null when an attachment says it all.
   */
  words:
    | ((
        onLongPress: (() => void) | undefined,
        tail: r<ReactNode> | null,
      ) => ReactNode)
    | null;
  /** The attachment's view, given the frame it fills; null for a message without one. */
  media: ((frame: r<PhotoFrame>) => ReactNode) | null;
  /** The memory sparkle, drawn inside at the bubble's top-right; null when the message has none. */
  sparkle: ReactNode;
  /**
   * The memories were still being read when the bubble was first drawn, so a sparkle that shows now arrived after the bubble:
   * it fades in where it stands (it takes no room from the words, so nothing moves) instead of appearing in one frame.
   */
  sparkleLate?: boolean;
  /**
   * A long press asks for the message's options, and a screen reader offers
   * it by `label`: Android's selection mode, with the platform's haptic. On
   * iOS the context menu around the bubble owns the long press, so it is not
   * the bubble's there.
   */
  onLongPress?: { run: () => void; label: string };
  /**
   * The bubble's width in points: at most this wide, or this wide for a photo.
   * For a bubble drawn inside a native view, which sizes to its content and so
   * has no parent width for a share; otherwise the bubble takes 78% of its row.
   */
  width?: number;
  /**
   * The bubble is the top of its inline group (C137): it takes the group's whole width, which is its `width` where that
   * is given (a bubble hosted by a native view has no parent to take the group's width from).
   */
  grouped?: boolean;
  /** A tap on the bubble, and what a screen reader says it does. */
  onPress?: { run: () => void; hint: string };
  /** What else a screen reader can do with the bubble (its links), run by name. */
  actions?: readonly BubbleAction[];
  onAction?: (name: string) => void;
};

/**
 * The words and the time, as WhatsApp sets them: the words wrap to the bubble's whole inner width and the time stands at the bottom-right,
 * on the last line when it has room and on a line of its own when it has not. The time's room is laid inline after the last word as an
 * invisible copy of the time (`Meta`, so its width is exactly the time's and the ticks'), and the real one is drawn over it at the corner:
 * the words' first wrap is the final one, whatever the bubble's width or the status that follows (N7). A bubble whose sparkle was there when
 * it was drawn keeps a free column for it beside the words (V9: the sparkle stands over the time's column); so does a removed message's notice.
 */
function TextRow(
  props: r<{
    view: BubbleView;
    words: (tail: r<ReactNode> | null) => ReactNode;
    sparkleLine: boolean;
    inline: boolean;
  }>,
) {
  const line = useSparkleLine();
  const above = useLineGrowth(props.sparkleLine ? line : 0);
  const { view } = props;
  if (props.inline)
    return (
      // A sparkle that arrives after the bubble was drawn gains its line above the words on the same spring as the one beside a short message's time (LT-1).
      <Animated.View style={{ paddingTop: above }}>
        {props.words(
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ opacity: 0, paddingLeft: bubble.timeGap }}
          >
            <Meta view={view} />
          </View>,
        )}
        <View style={{ position: "absolute", right: 0, bottom: 0 }}>
          <Meta view={view} />
        </View>
      </Animated.View>
    );
  const words = props.words(null);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "flex-end",
        gap: bubble.timeGap,
      }}
    >
      {words !== null && (
        <View style={{ flexShrink: 1, flexGrow: 1 }}>{words}</View>
      )}
      {/* A message that is one line gives its sparkle a line of its own over the time (LT-1): the time's column is as tall as the sparkle's line and the time; a longer message is taller than that already, and its sparkle stands over the free column of its first line. */}
      <Animated.View style={{ paddingTop: above }}>
        <Meta view={view} />
      </Animated.View>
    </View>
  );
}

/** What sits above the words or the photo: the sender's name and the quote. */
function Header(props: r<{ view: BubbleView; room: SparkleRoom }>) {
  const { view } = props;
  return (
    <>
      {view.name !== null && (
        <View
          style={{
            paddingRight: props.room === "name" ? bubble.sparkleRoom : 0,
          }}
        >
          <NameLine name={view.name} />
        </View>
      )}
      {view.quote !== null && (
        <View
          style={{
            marginTop: view.name === null ? 0 : bubble.nameToQuote,
            marginBottom: bubble.quoteToText,
            paddingRight: props.room === "quote" ? bubble.sparkleRoom : 0,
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
  room: SparkleRoom;
  words: (tail: r<ReactNode> | null) => ReactNode;
  /** The sparkle was there when the bubble was drawn: the words keep a column free for it. */
  sparkleKnown: boolean;
};

/** Whether the words take the time inline after them: not a removed notice, nor a bubble that keeps a column free for its sparkle. */
function takesTime(props: r<BodyProps>, sparkleLine: boolean): boolean {
  return !props.view.removed && !(sparkleLine && props.sparkleKnown);
}

/** A photo's frame inside its bubble, and the time it carries when no caption does. */
function photoFrame(view: r<BubbleView>): PhotoFrame {
  const above = view.name !== null || view.quote !== null;
  const below = view.text !== null;
  return {
    corners: photoCorners(view.corners, { above, below }),
    pill: below ? null : view.time,
  };
}

/** A photo bubble: the header and caption inside, the photo between at the bubble's width. */
function PhotoBody(props: r<BodyProps>) {
  const { view } = props;
  const header = view.name !== null || view.quote !== null;
  const padH = bubble.padH - bubble.photoInset;
  const padV = bubble.padV - bubble.photoInset;
  return (
    <>
      {header && (
        <View
          style={{
            paddingHorizontal: padH,
            paddingTop: padV,
            paddingBottom: bubble.photoHeaderGap,
          }}
        >
          <Header view={view} room={props.room} />
        </View>
      )}
      {props.media?.(photoFrame(view))}
      {view.text !== null && (
        <View
          style={{
            paddingHorizontal: padH,
            paddingTop: bubble.photoCaptionGap,
            paddingBottom: padV,
          }}
        >
          <TextRow
            view={view}
            words={props.words}
            sparkleLine={false}
            inline={takesTime(props, false)}
          />
        </View>
      )}
    </>
  );
}

/** A text bubble, with a named attachment (a file, a voice message) above its words if it has one. */
function TextBody(props: r<BodyProps>) {
  const { view } = props;
  const sparkleLine = props.room === "text" && props.media === null;
  return (
    <>
      <Header view={view} room={props.room} />
      {props.media?.({ corners: view.corners, pill: null })}
      <TextRow
        view={view}
        words={props.words}
        sparkleLine={sparkleLine}
        inline={takesTime(props, sparkleLine)}
      />
    </>
  );
}

/**
 * The sparkle at the bubble's top-right: on the name or quote line's middle where there is one (a line of one row, which gives
 * up its end for it), else in the corner over the time's column; on a bare photo, in a dark pill on the photo. A `late` one fades
 * in at its place over 200 ms (it changes no layout, V9).
 */
function SparkleSlot(
  props: r<{ room: SparkleRoom; late: boolean; children: ReactNode }>,
) {
  const theme = useTheme();
  const onPhoto = bubble.photoInset + bubble.sparkleOnPhoto;
  const opacity = useRef(new Animated.Value(props.late ? 0 : 1));
  useEffect(() => {
    if (!props.late) return;
    Animated.timing(opacity.current, {
      toValue: 1,
      duration: MOTION_ROLES.loading.reveal,
      useNativeDriver: true,
    }).start();
  }, [props.late]);
  return (
    <Animated.View
      style={[
        props.room === "none"
          ? {
              position: "absolute",
              top: onPhoto,
              right: onPhoto,
              padding: bubble.sparklePillPad,
              borderRadius: bubble.sparklePillRadius,
              backgroundColor: theme.color.scrim.media,
            }
          : {
              position: "absolute",
              top:
                props.room === "text"
                  ? bubble.sparkleCorner
                  : bubble.padV + bubble.sparkleDrop,
              right: bubble.padH,
            },
        { opacity: opacity.current },
      ]}
    >
      {props.children}
    </Animated.View>
  );
}

/** The name of the screen-reader action that asks for the message's options. */
const OPTIONS = "longpress";

type LongPress = {
  /** What a screen reader's action runs: the options, with no haptic (it is not a press). */
  run: () => void;
  /** What a press runs: the platform's haptic, then the options. */
  press: () => void;
  label: string;
};

/** The bubble's own long press: Android's alone, with its haptic (iOS's context menu owns it, and gives its own). */
function longPressOf(
  onLongPress: r<NonNullable<BubbleProps["onLongPress"]>> | undefined,
  platform: "ios" | "android",
): LongPress | undefined {
  if (onLongPress === undefined || platform !== "android") return undefined;
  return {
    label: onLongPress.label,
    run: onLongPress.run,
    press: () => {
      void haptic.longPress();
      onLongPress.run();
    },
  };
}

/** The bubble reads as one element to a screen reader: its options and links are actions of it. */
function accessibilityOf(
  props: r<BubbleProps>,
  options: r<LongPress> | undefined,
) {
  const actions = [
    ...(options === undefined ? [] : [{ name: OPTIONS, label: options.label }]),
    ...(props.onAction === undefined ? [] : (props.actions ?? [])),
  ];
  if (actions.length === 0) return {};
  return {
    accessibilityActions: actions.map((action: r<BubbleAction>) => ({
      name: action.name,
      label: action.label,
    })),
    onAccessibilityAction: (event: r<AccessibilityActionEvent>) => {
      const name = event.nativeEvent.actionName;
      if (name === OPTIONS) options?.run();
      else props.onAction?.(name);
    },
  };
}

/** A tap on the bubble, and the hint that says what it does; nothing on a bubble without one. */
function tapOf(onPress: r<NonNullable<BubbleProps["onPress"]>> | undefined) {
  if (onPress === undefined) return {};
  return { onPress: onPress.run, accessibilityHint: onPress.hint };
}

/** The bubble's own fill, padding and corners: a photo is inset, words are padded. */
function surfaceStyle(
  view: r<BubbleView>,
  photo: boolean,
  fill: r<{ mine: ColorValue; theirs: ColorValue }>,
) {
  return [
    { backgroundColor: view.mine ? fill.mine : fill.theirs },
    photo
      ? { padding: bubble.photoInset }
      : { paddingHorizontal: bubble.padH, paddingVertical: bubble.padV },
    cornerStyle(view.corners),
  ];
}

/**
 * The bubble's outer box: at most its width, and exactly that for a photo and for the top of an inline group hosted by
 * a native view, which is the group's whole width (the screen gives it the group's own), so its time ends on the
 * cards' edge, and it keeps that width while the reply sheet is up and the group is not drawn (AD5-3).
 */
function outerBox(props: r<BubbleProps>, photo: boolean) {
  const most = props.grouped === true ? "100%" : bubble.share;
  const width: DimensionValue = props.width ?? most;
  const exact = photo || (props.grouped === true && props.width !== undefined);
  return exact ? { width } : { maxWidth: width };
}

/** The screen's raised step: an incoming bubble's fill, and what its content sits on. */
const ON_SCREEN = { scope: "screen", level: "base", fill: null } as const;

/**
 * One message's bubble (ui.md 3.2): an incoming one is a raised surface,
 * lighter than the page in light and dark on both platforms (§0 R-1), the
 * user's own the `accent.mine` role with its own text colour (the accent in
 * light, a mid-dark grey with light text in dark, C144); a deleted message
 * is its notice, set apart in the secondary label with the removed mark.
 * Corners are the bubble's outside and tight where it touches its neighbour,
 * with the tail on the sender's side under a single bubble and the last of a
 * run; a photo is inset with concentric corners and carries the time in a
 * pill; the memory sparkle sits inside at the top-right. No shadow (§0 R-9): the reply sheet's lift
 * sets the bubble apart by dimming what is around it (`Timeline`). A long
 * press asks for the message's options where it is given a handler. The
 * whole bubble reads as one element to a screen reader, with its actions;
 * the sparkle stays its own button over it.
 */
export function Bubble(props: r<BubbleProps>) {
  const theme = useTheme();
  const { view } = props;
  const photo = view.photo && props.media !== null;
  const room = sparkleRoom(view, props.sparkle !== null);
  const longPress = longPressOf(props.onLongPress, theme.platform);
  const box = outerBox(props, photo);
  // The conversation's ladder (OWN-4, T14): an incoming bubble is the bubble step, one above the canvas, in both looks.
  const surface = {
    ...resolveSurface(theme, ON_SCREEN, "raised", undefined),
    fill: theme.color.surface.conversation.bubble,
  };
  const words = (tail: r<ReactNode> | null): ReactNode =>
    view.removed ? (
      <RemovedNotice text={view.text ?? ""} mine={view.mine} />
    ) : props.words === null ? null : (
      props.words(longPress?.press, tail)
    );
  // The words' layout is decided at the first draw: a sparkle that is there then keeps its column free; one that arrives later is drawn over the corner.
  const sparkleKnown = useRef(
    props.sparkle !== null && props.sparkleLate !== true,
  ).current;
  const body = { view, media: props.media, room, words, sparkleKnown };
  // A bubble with nothing to press is a view: only what acts is a button to a screen reader.
  const acts = longPress !== undefined || props.onPress !== undefined;
  const Surface = acts ? Pressable : View;
  return (
    <View style={box}>
      <SurfaceContext value={surface}>
        <Surface
          accessible
          {...(acts ? { accessibilityRole: "button" as const } : {})}
          accessibilityLabel={view.label}
          {...accessibilityOf(props, longPress)}
          {...(longPress === undefined ? {} : { onLongPress: longPress.press })}
          {...tapOf(props.onPress)}
          style={surfaceStyle(view, photo, {
            mine: theme.color.accent.mine,
            theirs: surface.fill,
          })}
        >
          {photo ? <PhotoBody {...body} /> : <TextBody {...body} />}
        </Surface>
      </SurfaceContext>
      {props.sparkle !== null && (
        <SparkleSlot room={room} late={props.sparkleLate === true}>
          {props.sparkle}
        </SparkleSlot>
      )}
    </View>
  );
}
