import { Pressable, View } from "react-native";
import { plural } from "../../../lib/format/plural";
import { useTheme } from "../../theme/useTheme";
import { hitSlopFor } from "../../primitives/hit";
import { Icon } from "../../primitives/Icon";
import { useGlyphBox } from "../../primitives/iconSize";
import type { IconTone } from "../../primitives/tone";
import { pressFeedback } from "../../primitives/press";
import { CONVERSATION } from "../../theme/conversation";

/** How far a second sparkle overlaps the first, as a share of a sparkle. */
const OVERLAP = 0.45;

/**
 * The height of the line a sparkle takes in the corner of a bubble whose words are one line, measured from the top of the bubble's
 * content (its padding): the sparkle stands `sparkleCorner` from the bubble's top, in the padding, and ends `sparkleToTime` above the
 * time's line. It is the sparkle's own box, so it grows with the text size (LT-1).
 */
export function useSparkleLine(): number {
  const box = useGlyphBox("caption");
  const { padV, sparkleCorner, sparkleToTime } = CONVERSATION.bubble;
  return Math.max(0, sparkleCorner + box - padV) + sparkleToTime;
}

/** The glyph tone each tone draws in. */
const TONE_COLOR = {
  tint: "accent",
  onBubble: "onMine",
  onFixed: "onMedia",
} as const satisfies Record<string, IconTone>;

export type SparkleProps = {
  /** Memories drawn from the message: none draws nothing, one a sparkle, several two. */
  count: number;
  /**
   * `onBubble` is for a sparkle on an outgoing bubble, where the tint would not
   * show; `onFixed` is the white of a fill that is the same in light and dark,
   * a photo's dark pill.
   */
  tone?: "tint" | "onBubble" | "onFixed";
  /** Opens the memories. */
  onPress?: () => void;
};

/** The memory mark inside a bubble: one sparkle for one memory, two overlapping for several. */
export function Sparkle(props: r<SparkleProps>) {
  const theme = useTheme();
  const box = useGlyphBox("caption");
  if (props.count <= 0) return null;
  const tone = TONE_COLOR[props.tone ?? "tint"];
  const label = `${String(props.count)} ${plural(props.count, "memory", "memories")} from this message`;
  const glyphs = (
    <View style={{ flexDirection: "row" }}>
      <Icon name="memory" size="caption" tone={tone} />
      {props.count > 1 && (
        <View style={{ marginLeft: -OVERLAP * box }}>
          <Icon name="memory" size="caption" tone={tone} />
        </View>
      )}
    </View>
  );
  if (props.onPress === undefined)
    return (
      <View accessible accessibilityRole="image" accessibilityLabel={label}>
        {glyphs}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={hitSlopFor(theme, { width: box, height: box })}
      onPress={props.onPress}
      {...pressFeedback(theme, {}, { borderless: true })}
    >
      {glyphs}
    </Pressable>
  );
}
