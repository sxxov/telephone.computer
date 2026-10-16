import { View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

/** One character's tile. */
const TILE_WIDTH = 34;
const TILE_HEIGHT = 56;

/**
 * WhatsApp's 8-character code in two groups of four, one tile per character,
 * in a fixed-width face the person can read out and type in WhatsApp. The
 * code is shown on screen and in the platform display; it is never logged.
 */
export function PairingCode(props: r<{ code: string }>) {
  const theme = useTheme();
  const groups = props.code.split("-");
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Link code ${props.code}`}
      style={{
        flexDirection: "row",
        justifyContent: "center",
        gap: theme.space.md + 2,
      }}
    >
      {groups.map((group: string, index: number) => (
        <View key={index} style={{ flexDirection: "row", gap: theme.space.xs }}>
          {[...group].map((character: string, place: number) => (
            <View
              key={place}
              style={{
                width: TILE_WIDTH,
                height: TILE_HEIGHT,
                borderRadius: 10,
                backgroundColor: theme.colors.fill,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text role="largeTitle" strong mono center>
                {character}
              </Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
