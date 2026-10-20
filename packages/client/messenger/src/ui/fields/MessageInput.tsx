import { TextInput } from "react-native";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";

export type MessageInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** What an empty input says, and what a screen reader names it: "Message". */
  placeholder: string;
  /** Sends from the keyboard, where the platform offers it. */
  onSubmit?: () => void;
  disabled?: boolean;
  layout?: Layout;
};

/**
 * The growing multi-line input of the composer and Ask. Stub: a React Native
 * multi-line input; UL-21 sets its growth and host.
 */
export function MessageInput(props: r<MessageInputProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  return (
    <TextInput
      multiline
      accessibilityLabel={props.placeholder}
      placeholder={props.placeholder}
      value={props.value}
      onChangeText={props.onChange}
      editable={props.disabled !== true}
      {...(props.onSubmit === undefined
        ? {}
        : { onSubmitEditing: props.onSubmit })}
      style={[
        theme.textStyle.body.rn,
        { color: theme.color.text.primary },
        placement,
      ]}
    />
  );
}
