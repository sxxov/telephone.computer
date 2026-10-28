import { View } from "react-native";
import { GlassPlate } from "../../primitives/GlassPlate";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { Variant, Variants } from "../Demo";

/**
 * The Liquid Glass of an input drawn in React Native (C147): a plate behind the field's box, the system's regular glass
 * in the given corner radius, filling whatever box the field takes. On iOS only; Android draws its own fields.
 */
export function GlassPlatePage() {
  const theme = useTheme();
  if (theme.platform === "android")
    return (
      <Variants>
        <Variant name="iOS only: Android's fields are Material's own">
          <Text textStyle="supporting" tone="secondary">
            The glass plate sits behind the search fields of sheets and pickers
            on iOS.
          </Text>
        </Variant>
      </Variants>
    );
  return (
    <Variants>
      <Variant name="One line, the control radius">
        <View
          style={{
            minHeight: theme.size.control.search,
            justifyContent: "center",
            paddingHorizontal: theme.spacing[3],
          }}
        >
          <GlassPlate radius={theme.radius.control} />
          <Text textStyle="body">A field's words on the glass</Text>
        </View>
      </Variant>
      <Variant name="Two lines: the plate follows the box">
        <View
          style={{
            paddingVertical: theme.spacing[3],
            paddingHorizontal: theme.spacing[3],
          }}
        >
          <GlassPlate radius={theme.radius.control} />
          <Text textStyle="body">
            A longer entry that wraps onto a second line, so the plate is as
            tall as the field is
          </Text>
        </View>
      </Variant>
    </Variants>
  );
}
