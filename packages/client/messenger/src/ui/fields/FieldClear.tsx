import { View } from "react-native";
import { IconButton } from "../controls/IconButton";
import { Icon } from "../primitives/Icon";
import { Touchable } from "../primitives/Touchable";
import { useTheme } from "../theme/useTheme";

type FieldClearProps = {
  /** What a screen reader says: "Clear". */
  label: string;
  onPress: () => void;
};

/**
 * The clear control at the trailing end of a field that holds text (the Ask
 * field's), in each platform's own idiom (T15, T18). iOS draws the system's
 * clear button, as a text field's own is: a filled circle with a cross (the
 * `clear` symbol, one em of body) in the tertiary label tone, not a bare cross
 * as large as the words. Android draws Material's close, a tertiary icon button.
 * Both keep the touch target.
 */
export function FieldClear(props: r<FieldClearProps>) {
  const theme = useTheme();
  if (theme.platform === "android")
    return (
      <IconButton
        icon="close"
        accessibilityLabel={props.label}
        emphasis="tertiary"
        onPress={props.onPress}
      />
    );
  return (
    <Touchable
      onPress={props.onPress}
      accessibilityLabel={props.label}
      feedback="control"
    >
      <View
        style={{
          width: theme.size.hit,
          height: theme.size.hit,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="clear" size="body" tone="tertiary" />
      </View>
    </Touchable>
  );
}
