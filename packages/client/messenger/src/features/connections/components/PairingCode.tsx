import { View } from "react-native";
import { Text } from "../../../ui/components/Text";

/** What a screen reader says: each character on its own, a pause between the two groups. */
function spoken(code: string): string {
  const groups = code
    .split("-")
    .map((group: string) => [...group].join(" "))
    .join(", ");
  return `Link code ${groups}`;
}

/**
 * WhatsApp's 8-character code in two groups of four, as text in a fixed-width
 * face the person can read out and type in WhatsApp, or press and hold to
 * select and copy. It is sized by the large title text style, so it follows
 * the person's text size and wraps between the groups when it must, instead of
 * clipping in fixed tiles. The code is shown on screen and in the platform
 * display; it is never logged.
 */
export function PairingCode(props: r<{ code: string }>) {
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={spoken(props.code)}
      style={{ alignItems: "center" }}
    >
      <Text role="largeTitle" strong mono center selectable>
        {props.code}
      </Text>
    </View>
  );
}
