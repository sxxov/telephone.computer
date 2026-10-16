import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { sourceCaption } from "../text";

/** The caption that ends the screen, saying the options are the source app's. */
export function SourceCaption(props: r<{ network: SourceNetwork }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        marginTop: theme.space.lg,
        marginHorizontal:
          theme.platform === "ios" ? theme.space.xs : theme.space.lg,
      }}
    >
      <Text role="caption" color="labelSecondary">
        {sourceCaption(props.network)}
      </Text>
    </View>
  );
}
