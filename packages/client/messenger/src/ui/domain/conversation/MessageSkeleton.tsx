import { useContext, useEffect } from "react";
import { View } from "react-native";
import { BarUnderContext } from "./barUnder";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { HIDDEN } from "../../primitives/a11y";
import { CONVERSATION } from "../../theme/conversation";
import { cornerStyle } from "../../theme/radius";
import { useTheme } from "../../theme/useTheme";

const { bubble, row } = CONVERSATION;

/**
 * How wide a placeholder bubble is, as a share of the room between the avatar column and the row's far side: the most a
 * bubble takes (78 %, `bubble.share`) and two shorter ones. Whole strings, so the sizes are named here and not typed
 * into a style.
 */
const WIDTHS = { wide: "78%", mid: "56%", narrow: "37%" } as const;

/** One placeholder message: who it is from, how many lines of words, and how wide its bubble is. */
type Shape = {
  mine: boolean;
  lines: 1 | 2 | 3;
  size: keyof typeof WIDTHS;
};

/**
 * The placeholder messages, newest first: a conversation's usual run of short and long messages, in turn from each
 * side. Seeded, never random, so the same chat draws the same placeholder every time.
 */
const SHAPES: readonly Shape[] = [
  { mine: false, lines: 2, size: "wide" },
  { mine: true, lines: 1, size: "narrow" },
  { mine: false, lines: 3, size: "wide" },
  { mine: true, lines: 2, size: "mid" },
  { mine: false, lines: 1, size: "narrow" },
  { mine: true, lines: 3, size: "wide" },
  { mine: false, lines: 2, size: "mid" },
  { mine: true, lines: 1, size: "narrow" },
];

/** How far down the placeholders are said to have scrolled under the bar: any, as the bar reads it. */
const UNDER = 2;

/** The words' lines of one placeholder bubble, the last one short as a paragraph's is. */
const LINE_SEEDS = [0, 1, 2] as const;

/**
 * One message's placeholder (OWN-6, T13): the incoming or outgoing bubble at the real padding and corners, a name line
 * when the chat is a group, one to three lines of words at the body's line height and the time's slot at the last
 * line's end, in the row's own geometry: the avatar column of a group, the same room above and the same side. It is
 * the size a message of that many lines will be, so the list that replaces the placeholders is built from the same
 * paddings.
 */
function MessageRowSkeleton(props: r<{ shape: Shape; group: boolean }>) {
  const theme = useTheme();
  const { shape } = props;
  const named = props.group && !shape.mine;
  return (
    <View
      {...HIDDEN}
      style={{
        paddingTop: row.betweenRuns,
        flexDirection: "row",
        alignItems: "flex-end",
        gap: row.avatarGap,
      }}
    >
      {named ? <Skeleton.Circle size="inline" /> : null}
      <View style={{ flex: 1 }}>
        <View
          style={[
            {
              width: WIDTHS[shape.size],
              alignSelf: shape.mine ? "flex-end" : "flex-start",
              paddingHorizontal: bubble.padH,
              paddingVertical: bubble.padV,
              backgroundColor: theme.color.surface.conversation.bubble,
            },
            cornerStyle({
              topLeft: theme.radius.bubble,
              topRight: theme.radius.bubble,
              bottomLeft: shape.mine
                ? theme.radius.bubble
                : theme.radius.bubbleJoined,
              bottomRight: shape.mine
                ? theme.radius.bubbleJoined
                : theme.radius.bubble,
            }),
          ]}
        >
          {named ? <Skeleton.Line textStyle="caption" width="38%" /> : null}
          {LINE_SEEDS.slice(0, shape.lines).map((seed) => (
            <Skeleton.Line key={seed} textStyle="body" seed={seed} />
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * The timeline while its first page is read (OWN-6, T13; `Arrival`): placeholder messages that fill the window,
 * newest at the bottom (the run of placeholders twice over, which covers any phone's window; the rest is clipped),
 * resting above the composer as the messages will, under one shimmer. Never a line of words that
 * the list then replaces ("Loading messages…"). `bottom` is where the list's content ends above the floating
 * composer; the top runs under the header, as the list's does.
 */
export function MessageListSkeleton(
  props: r<{ bottom: number; group: boolean | null }>,
) {
  const theme = useTheme();
  // The placeholders run under the bar as messages will, so the bar is in its scrolled tone from the first frame and does not step when the list arrives (Android).
  const bar = useContext(BarUnderContext);
  useEffect(() => bar.report(UNDER), [bar.report]);
  return (
    <View
      pointerEvents="none"
      style={{
        flex: 1,
        justifyContent: "flex-end",
        overflow: "hidden",
        paddingHorizontal: theme.spacing[4],
        paddingBottom: props.bottom,
      }}
    >
      <Shimmer label="Loading messages">
        {
          // The run twice over covers any phone's window; the rest is clipped. Newest first, so the column, which runs from the bottom, is read upward.
          [...SHAPES, ...SHAPES]
            .map((shape: r<Shape>, index: number) => (
              <MessageRowSkeleton
                key={index}
                shape={shape}
                group={props.group === true}
              />
            ))
            .reverse()
        }
      </Shimmer>
    </View>
  );
}
