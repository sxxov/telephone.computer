import { useEffect, useState, type ComponentProps } from "react";
import { View } from "react-native";
import { Bubble, Sparkle, type BubbleView } from "../../index";
import { useTheme } from "../../theme/useTheme";
import { Variant } from "../Demo";

/** How long after the page opens the message's memory arrives. */
const MEMORY_ARRIVES_MS = 900;

/**
 * A one-line message whose memory is read after the bubble was drawn (LT-1, T13): its sparkle gains it a line, which opens on one
 * short spring, not in one frame, and the bubble under it moves down with the spring. A conversation that knows its memories at
 * the first paint never shows it; this is the case it cannot know in time.
 */
export function LateSparkleVariant(
  props: r<{ view: BubbleView; words: ComponentProps<typeof Bubble>["words"] }>,
) {
  const theme = useTheme();
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), MEMORY_ARRIVES_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Variant name="A short message whose memory arrives late: its line opens on one spring, and the bubble under it moves with it">
      <View style={{ gap: theme.spacing[1] }}>
        <Bubble
          view={props.view}
          words={props.words}
          media={null}
          sparkleLate
          sparkle={arrived ? <Sparkle count={1} tone="tint" /> : null}
        />
        <Bubble
          view={props.view}
          words={props.words}
          media={null}
          sparkle={null}
        />
      </View>
    </Variant>
  );
}
