import { Pressable, View } from "react-native";
import { hitSlopFor } from "./hit";
import { Icon } from "./Icon";

/** The memory mark's glyph size, and how far a second sparkle overlaps the first. */
const SIZE = 14;
const OVERLAP = 6;

export type SparkleProps = {
  /** Memories drawn from the message: none draws nothing, one a sparkle, several two. */
  count: number;
  /** Opens the memories' sources. */
  onPress?: () => void;
};

/** The memory mark inside a bubble: one sparkle for one memory, two overlapping for several. */
export function Sparkle(props: r<SparkleProps>) {
  if (props.count <= 0) return null;
  const label = `${String(props.count)} ${props.count === 1 ? "memory" : "memories"} from this message`;
  const glyphs = (
    <View style={{ flexDirection: "row" }}>
      <Icon name="memory" size={SIZE} color="tint" />
      {props.count > 1 && (
        <View style={{ marginLeft: -OVERLAP }}>
          <Icon name="memory" size={SIZE} color="tint" />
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
