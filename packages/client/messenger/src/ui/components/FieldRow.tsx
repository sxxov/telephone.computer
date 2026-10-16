import { TextInput, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { Text } from "./Text";

/** The label's column, so the fields of one list line up. */
const LABEL_WIDTH = 84;

export type FieldRowProps = {
  /** Names the field, shown beside it and spoken: "Name". */
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  /** `phone`, `code` and `name` set the keyboard and the autofill hint. */
  kind?: "text" | "name" | "phone" | "code" | "secret";
  maxLength?: number;
  /** The label above the field, for a long label; beside it by default. */
  stacked?: boolean;
  /** The keyboard's return key finishes the field. */
  onSubmit?: () => void;
  disabled?: boolean;
};

/** What each kind of field asks the keyboard and the autofill for. */
const KINDS = {
  text: { autoCapitalize: "none", autoCorrect: false },
  name: {
    autoCapitalize: "words",
    autoComplete: "name",
    textContentType: "name",
  },
  phone: {
    keyboardType: "phone-pad",
    autoComplete: "tel-national",
    textContentType: "telephoneNumber",
  },
  code: {
    keyboardType: "number-pad",
    autoComplete: "one-time-code",
    textContentType: "oneTimeCode",
  },
  secret: {
    autoCapitalize: "none",
    autoCorrect: false,
    secureTextEntry: true,
    textContentType: "password",
  },
} as const;

/**
 * A labelled text field that sits in a ListGroup like a row: the label on the
 * left, the field filling the rest. The text is 17 pt in the label colour and
 * the field has no border of its own; the group's surface is its container.
 */
export function FieldRow(props: r<FieldRowProps>) {
  const theme = useTheme();
  const type = theme.type.body;
  const disabled = props.disabled === true;
  const stacked = props.stacked === true;
  return (
    <View
      style={
        stacked
          ? {
              paddingHorizontal: theme.space.lg,
              paddingVertical: theme.space.sm,
            }
          : {
              minHeight: theme.size.row,
              flexDirection: "row",
              alignItems: "center",
              gap: theme.space.md,
              paddingHorizontal: theme.space.lg,
            }
      }
    >
      <View style={stacked ? undefined : { width: LABEL_WIDTH }}>
        <Text
          role={stacked ? "caption" : "body"}
          color={stacked ? "labelSecondary" : "label"}
        >
          {props.label}
        </Text>
      </View>
      <TextInput
        accessibilityLabel={props.label}
        editable={!disabled}
        maxFontSizeMultiplier={type.maxFontSizeMultiplier}
        maxLength={props.maxLength}
        onChangeText={props.onChangeText}
        onSubmitEditing={props.onSubmit}
        placeholder={props.placeholder}
        placeholderTextColor={theme.colors.labelSecondary}
        returnKeyType={props.onSubmit === undefined ? "default" : "done"}
        selectionColor={theme.colors.tint}
        style={{
          flex: stacked ? undefined : 1,
          minWidth: 0,
          minHeight: stacked ? theme.size.row - theme.space.xl : theme.size.row,
          padding: 0,
          fontSize: type.fontSize,
          color: theme.colors[disabled ? "disabledLabel" : "label"],
        }}
        value={props.value}
        {...KINDS[props.kind ?? "text"]}
      />
    </View>
  );
}
