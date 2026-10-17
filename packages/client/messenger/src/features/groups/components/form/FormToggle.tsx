import {
  ListItem,
  Switch,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { clickable, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Text, Toggle } from "@expo/ui/swift-ui";
import {
  disabled as disabledModifier,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import { switchColors } from "../../../../ui/components/nativeModifiers";
import { useTheme } from "../../../../ui/theme/useTheme";

export type FormToggleProps = {
  label: string;
  /** A line under the label that says what the switch means. */
  subtitle?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
};

/** A switch row: SwiftUI's `Toggle` on iOS, a Material 3 list item with `Switch` on Android. */
export function FormToggle(props: r<FormToggleProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const off = props.disabled === true;
  if (theme.platform === "ios")
    return (
      <Toggle
        isOn={props.value}
        onIsOnChange={props.onValueChange}
        modifiers={[disabledModifier(off)]}
      >
        <Text>{props.label}</Text>
        {props.subtitle !== undefined && (
          <Text
            modifiers={[
              font({ textStyle: "footnote" }),
              foregroundStyle(tokens.mutedForeground),
            ]}
          >
            {props.subtitle}
          </Text>
        )}
      </Toggle>
    );
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        contentColor: off ? tokens.disabledForeground : tokens.foreground,
        supportingContentColor: tokens.mutedForeground,
      }}
      modifiers={[
        ...(off ? [] : [clickable(() => props.onValueChange(!props.value))]),
        semantics({
          contentDescription: [props.label, props.subtitle]
            .filter((part: string | undefined) => part !== undefined)
            .join(", "),
        }),
      ]}
    >
      <ListItem.HeadlineContent>
        <ComposeText>{props.label}</ComposeText>
      </ListItem.HeadlineContent>
      {props.subtitle !== undefined && (
        <ListItem.SupportingContent>
          <ComposeText>{props.subtitle}</ComposeText>
        </ListItem.SupportingContent>
      )}
      <ListItem.TrailingContent>
        {/* The row is the control: a tap on it flips the switch, so the switch itself takes no taps. */}
        <Switch
          value={props.value}
          enabled={!off}
          colors={switchColors(tokens)}
        />
      </ListItem.TrailingContent>
    </ListItem>
  );
}
