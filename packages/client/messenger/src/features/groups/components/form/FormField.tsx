import { ListItem, Text as ComposeText } from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import { TextInput } from "@expo/ui";
import { HStack, Text } from "@expo/ui/swift-ui";
import { accessibilityLabel } from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../../../../ui/theme/useTheme";

export type FormFieldProps = {
  /** The visible label, spoken as the field's name. */
  label: string;
  placeholder?: string;
  /** The text the field starts with; it keeps what is typed after that. */
  initial: string;
  onChange: (text: string) => void;
  /** The keyboard's action key: it adds or sends what was typed. */
  onSubmit?: (text: string) => void;
  /** An address gets the email keyboard and no capitals. */
  kind?: "name" | "email";
  maxLength?: number;
  disabled?: boolean;
  /** A new value starts the field again from `initial`: after an address was added, the field empties. */
  resetKey?: number;
};

function Input(props: r<FormFieldProps>) {
  const email = props.kind === "email";
  const ios = useTheme().platform === "ios";
  return (
    <TextInput
      key={props.resetKey ?? 0}
      defaultValue={props.initial}
      placeholder={props.placeholder ?? props.label}
      onChangeText={props.onChange}
      editable={props.disabled !== true}
      autoCapitalize={email ? "none" : "words"}
      autoCorrect={false}
      keyboardType={email ? "email-address" : "default"}
      returnKeyType={props.onSubmit === undefined ? "done" : "send"}
      textAlign={ios ? "right" : "left"}
      {...(props.onSubmit === undefined
        ? {}
        : { onSubmitEditing: props.onSubmit })}
      {...(props.maxLength === undefined ? {} : { maxLength: props.maxLength })}
    />
  );
}

/**
 * A text field row, labelled: the label at the start and SwiftUI's `TextField`
 * after it on iOS; Material 3's list item with the label over the field on
 * Android. The universal `TextInput` maps the keyboard, the capitals and the
 * action key on both.
 */
export function FormField(props: r<FormFieldProps>) {
  if (useTheme().platform === "ios")
    return (
      <HStack spacing={12} modifiers={[accessibilityLabel(props.label)]}>
        <Text>{props.label}</Text>
        <Input {...props} />
      </HStack>
    );
  return (
    <ListItem
      colors={{ containerColor: "transparent" }}
      modifiers={[semantics({ contentDescription: props.label })]}
    >
      <ListItem.OverlineContent>
        <ComposeText>{props.label}</ComposeText>
      </ListItem.OverlineContent>
      <ListItem.HeadlineContent>
        <Input {...props} />
      </ListItem.HeadlineContent>
    </ListItem>
  );
}
