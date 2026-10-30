import { useWindowDimensions, View } from "react-native";
import { Icon } from "../../primitives/Icon";
import { iconMetrics } from "../../primitives/iconSize";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import type { BubbleStatus } from "./bubbleTypes";

const { bubble } = CONVERSATION;

/**
 * The mark beside the time of the user's own message, as WhatsApp draws it: a
 * clock while it goes, one tick sent, two ticks delivered, and two ticks at the
 * full strength of the bubble's text once read. Sent and delivered are quieter
 * (`tickQuiet`), so read is told apart on any bubble fill, the accent in light
 * and the grey in dark, where a hue would not show.
 */
export function Ticks(props: r<{ status: BubbleStatus }>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { status } = props;
  const { box } = iconMetrics(theme, "micro", fontScale);
  const double = status !== "sent" && status !== "sending";
  // One slot for every mark: the clock of a send on its way, the tick, the double tick and the read ticks are the same width, so the
  // time's group never grows when the mark changes (a send's clock becoming its echo's ticks must not re-wrap the words, C150).
  const slot = box * (2 - bubble.tickOverlap);
  return (
    <View style={{ width: slot, alignItems: "flex-end" }}>
      {status === "sending" ? (
        <View style={{ opacity: bubble.tickQuiet }}>
          <Icon name="clock" size="micro" tone="onMine" />
        </View>
      ) : (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            opacity: status === "read" ? 1 : bubble.tickQuiet,
          }}
        >
          <Icon name="check" size="micro" tone="onMine" />
          {double && (
            // The second tick sits over the first's right half: one glyph's box less the overlap.
            <View style={{ marginLeft: -box * bubble.tickOverlap }}>
              <Icon name="check" size="micro" tone="onMine" />
            </View>
          )}
        </View>
      )}
    </View>
  );
}
