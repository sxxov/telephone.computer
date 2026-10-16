import { Pressable, View } from "react-native";
import type { ColorRole } from "../theme/theme";
import { hitSlopFor } from "./hit";
import { Icon } from "./Icon";

/** The memory mark's glyph size, and how far a second sparkle overlaps the first. */
const SIZE = 14;
const OVERLAP = 6;

export type SparkleProps = {
  /** Memories drawn from the message: none draws nothing, one a sparkle, several two. */
  count: number;
  /** `onBubble` is for a sparkle on an outgoing bubble, where the tint would not show. */
  tone?: "tint" | "onBubble";
  /** Opens the memories. */
  onPress?: () => void;
};

/** The memory mark inside a bubble: one sparkle for one memory, two overlapping for several. */
export function Sparkle(props: r<SparkleProps>) {
  if (props.count <= 0) return null;
  const color: ColorRole = props.tone === "onBubble" ? "onBubbleOut" : "tint";
  const label = `${String(props.count)} ${props.count === 1 ? "memory" : "memories"} from this message`;
  const glyphs = (
    <View style={{ flexDirection: "row" }}>
      <Icon name="memory" size={SIZE} color={color} />
      {props.count > 1 && (
        <View style={{ marginLeft: -OVERLAP }}>
          <Icon name="memory" size={SIZE} color={color} />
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
      hitSlop={hitSlopFor({ width: SIZE, height: SIZE })}
      onPress={props.onPress}
    >
      {glyphs}
    </Pressable>
  );
}
