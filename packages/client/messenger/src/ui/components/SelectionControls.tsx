import {
  Checkbox as ComposeCheckbox,
  RadioButton,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Pressable } from "react-native";
import { useTheme } from "../theme/useTheme";
import { Icon } from "./Icon";
import { NativeHost } from "./NativeHost";

export type CheckboxProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** What a screen reader says it ticks: "Select Mum". */
  label: string;
  disabled?: boolean;
};

export type RadioProps = {
  selected: boolean;
  onSelect: () => void;
  /** What a screen reader says it picks: "Team plan". */
  label: string;
  disabled?: boolean;
};

/** iOS has no checkbox or radio control: the SF Symbol marks, in a 44 pt button. */
function IosMark(
  props: r<{
    on: boolean;
    kind: "checkbox" | "radio";
    label: string;
    disabled: boolean;
    onPress: () => void;
  }>,
) {
  const theme = useTheme();
  const on = props.kind === "checkbox" ? "checkboxOn" : "radioOn";
  const off = props.kind === "checkbox" ? "checkboxOff" : "radioOff";
  return (
    <Pressable
      accessibilityRole={props.kind}
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.on, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={{
        width: theme.size.hit,
        height: theme.size.hit,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={props.on ? on : off}
        color={props.on ? "primary" : "subtle"}
      />
    </Pressable>
  );
}

/**
 * A standalone checkbox: Material 3's `Checkbox` on Android (its own 48 dp
 * touch target, the primary colour when ticked); the SF Symbol mark on iOS. A
 * row that is picked uses `FormRow selected` or `SelectMark` instead.
 * @deprecated Use a row's `selection` (§0 R-5). Kept for the features that import it until their screen card moves them (UL-30).
 */
export function Checkbox(props: r<CheckboxProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  if (theme.platform === "ios")
    return (
      <IosMark
        on={props.checked}
        kind="checkbox"
        label={props.label}
        disabled={disabled}
        onPress={() => props.onChange(!props.checked)}
      />
    );
  return (
    <NativeHost matchContents minHeight={theme.size.hit}>
      <ComposeCheckbox
        value={props.checked}
        enabled={!disabled}
        onCheckedChange={props.onChange}
        colors={{
          checkedColor: theme.tokens.primary,
          checkmarkColor: theme.tokens.primaryForeground,
          uncheckedColor: theme.tokens.mutedForeground,
        }}
        modifiers={[semantics({ contentDescription: props.label })]}
      />
    </NativeHost>
  );
}

/**
 * A standalone radio button: Material 3's `RadioButton` on Android; the SF Symbol mark on iOS.
 * @deprecated Use a row's `selection` (§0 R-5). Kept for the features that import it until their screen card moves them (UL-30).
 */
export function Radio(props: r<RadioProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  if (theme.platform === "ios")
    return (
      <IosMark
        on={props.selected}
        kind="radio"
        label={props.label}
        disabled={disabled}
        onPress={props.onSelect}
      />
    );
  return (
    <NativeHost matchContents minHeight={theme.size.hit}>
      <RadioButton
        selected={props.selected}
        enabled={!disabled}
        onClick={props.onSelect}
        colors={{
          selectedColor: theme.tokens.primary,
          unselectedColor: theme.tokens.mutedForeground,
        }}
        modifiers={[semantics({ contentDescription: props.label })]}
      />
    </NativeHost>
  );
}
