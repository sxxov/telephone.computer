import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { pressFeedback } from "../../../primitives/press";
import { Text } from "../../../primitives/Text";
import { CONVERSATION } from "../../../theme/conversation";
import { useTheme } from "../../../theme/useTheme";
import type { DockRoom } from "../dockRoom";

const { strip } = CONVERSATION;

export type ReplyStripProps = {
  /** Who sent the message the reply answers, as its bubble names them; "You" for the user's own. */
  name: string;
  /** The message's text, a clone of the bubble's. */
  text: string;
  /** How many suggestions wait; none draws no count. */
  count: number;
  /** Brings the reply sheet up again, and what a screen reader says it does; null for a reply with no sheet. */
  expand: { onPress: () => void; label: string } | null;
  /** What a screen reader says for a strip with no sheet: "Replying to Mei". */
  replyingLabel: string;
  /** Ends the reply: the strip and the sheet go. */
  onClose: () => void;
  /** What a screen reader says for the close button: "Cancel reply". */
  closeLabel: string;
  /** The reply has ended and the strip is going back into the field (the screen holds it for that): it takes no room at once. */
  leaving?: boolean;
  /**
   * The screen's dock, whose room the strip is drawn by; left out (the kit's own pages), the strip springs a room of its own.
   * `onMeasured` tells the dock the room the strip takes (its height and the gap) once its host has laid itself out.
   */
  dock?: { room: DockRoom; onMeasured: (room: number) => void };
};

/** The message's clone: its sender and up to two lines (ui.md 3.4); it wraps or truncates in the width the trailing controls leave. */
export function Clone(props: r<ReplyStripProps>) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0, gap: theme.spacing[1] }}>
      <View>
        <Text textStyle="supporting" strong tone="secondary" lines={1}>
          {props.name}
        </Text>
        <Text textStyle="supporting" lines={2}>
          {props.text}
        </Text>
      </View>
    </View>
  );
}

/** The strip's row box: at least a touch target tall, centred, the Reply glyph on the 16 pt margin. */
export function useRowBox() {
  const theme = useTheme();
  return {
    minHeight: Math.max(strip.minHeight, theme.size.hit),
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    paddingLeft: theme.spacing[4],
  } as const;
}

/** What presses the strip: it brings the sheet up, and says so; a strip with no sheet is one element that says what it answers. */
export function Pressing(
  props: r<{
    strip: r<ReplyStripProps>;
    box: r<ReturnType<typeof useRowBox>>;
    children: ReactNode;
  }>,
) {
  const theme = useTheme();
  const { expand } = props.strip;
  if (expand === null)
    return (
      <View
        accessible
        accessibilityLabel={props.strip.replyingLabel}
        style={props.box}
      >
        {props.children}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={expand.label}
      onPress={expand.onPress}
      {...pressFeedback(theme, props.box, { row: true })}
    >
      {props.children}
    </Pressable>
  );
}

/** The quote's bar beside the clone, in the secondary label. */
export function QuoteBar() {
  const theme = useTheme();
  return (
    <View
      style={{
        alignSelf: "stretch",
        width: CONVERSATION.quote.bar,
        borderRadius: CONVERSATION.quote.bar,
        backgroundColor: theme.color.text.secondary,
      }}
    />
  );
}
