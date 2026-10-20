import { TextInput } from "react-native";
import { Button } from "../controls/Button";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";
import type { Action, Layout } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";

/** What the field takes, which sets its keyboard, capitals and autofill. */
type TextFieldKind = "text" | "name" | "email" | "phone" | "number" | "code";

export type TextFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  kind?: TextFieldKind;
  placeholder?: string;
  /** Fixed text before the value: a country's dialling code. */
  prefix?: string;
  /** A button at the field's end: "Add". */
  trailingAction?: Action;
  /** A line under the field that helps. */
  supporting?: string;
  /** What is wrong with the value; it replaces `supporting` and marks the field. */
  error?: string;
  disabled?: boolean;
  /** The most characters it takes. */
  maxLength?: number;
  /** The return key finishes the field; without it the key closes the keyboard. */
  onSubmit?: () => void;
  layout?: Layout;
};

const KEYBOARD = {
  text: "default",
  name: "default",
  email: "email-address",
  phone: "phone-pad",
  number: "number-pad",
  code: "number-pad",
} as const;

/**
 * One controlled text field. Stub: a React Native input with its label and
 * lines; UL-13 draws the native field on both platforms.
 */
export function TextField(props: r<TextFieldProps>) {
  const theme = useTheme();
  const kind = props.kind ?? "text";
  return (
    <Stack
      gap="item"
      {...(props.layout === undefined ? {} : { layout: props.layout })}
    >
      <Text textStyle="supporting" tone="secondary">
        {props.label}
      </Text>
      <Stack direction="horizontal" gap="item" align="center">
        {props.prefix === undefined ? null : (
          <Text textStyle="body">{props.prefix}</Text>
        )}
        <TextInput
          accessibilityLabel={props.label}
          value={props.value}
          onChangeText={props.onChange}
          keyboardType={KEYBOARD[kind]}
          autoCapitalize={
            kind === "name" ? "words" : kind === "text" ? "sentences" : "none"
          }
          editable={props.disabled !== true}
          {...(props.placeholder === undefined
            ? {}
            : { placeholder: props.placeholder })}
          {...(props.maxLength === undefined
            ? {}
            : { maxLength: props.maxLength })}
          {...(props.onSubmit === undefined
            ? {}
            : { onSubmitEditing: props.onSubmit })}
          style={[
            theme.textStyle.body.rn,
            { flex: 1, color: theme.color.text.primary },
          ]}
        />
        {props.trailingAction === undefined ? null : (
          <Button
            label={props.trailingAction.label}
            onPress={props.trailingAction.onPress}
            emphasis="tertiary"
            size="small"
            {...(props.trailingAction.disabled === undefined
              ? {}
              : { disabled: props.trailingAction.disabled })}
          />
        )}
      </Stack>
      {props.error === undefined ? (
        props.supporting === undefined ? null : (
          <Text textStyle="caption" tone="secondary">
            {props.supporting}
          </Text>
        )
      ) : (
        <Text textStyle="caption" tone="destructive">
          {props.error}
        </Text>
      )}
    </Stack>
  );
}
