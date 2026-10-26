import { Pressable, View } from "react-native";
import { plural } from "../../../lib/format/plural";
import { useTheme } from "../../theme/useTheme";
import { hitSlopFor } from "../../primitives/hit";
import { Icon } from "../../primitives/Icon";
import type { IconTone } from "../../primitives/tone";
import { pressFeedback } from "../../primitives/press";

/** The memory mark's glyph size, and how far a second sparkle overlaps the first. */
const SIZE = 14;
const OVERLAP = 6;

/** The glyph tone each tone draws in. */
const TONE_COLOR = {
  tint: "accent",
  onBubble: "onAccent",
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
  if (props.count <= 0) return null;
  const tone = TONE_COLOR[props.tone ?? "tint"];
  const label = `${String(props.count)} ${plural(props.count, "memory", "memories")} from this message`;
  const glyphs = (
    <View style={{ flexDirection: "row" }}>
      <Icon name="memory" size={{ points: SIZE }} tone={tone} />
      {props.count > 1 && (
        <View style={{ marginLeft: -OVERLAP }}>
          <Icon name="memory" size={{ points: SIZE }} tone={tone} />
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
      hitSlop={hitSlopFor(theme, { width: SIZE, height: SIZE })}
      onPress={props.onPress}
      {...pressFeedback(theme, {}, { borderless: true })}
    >
      {glyphs}
    </Pressable>
  );
}
