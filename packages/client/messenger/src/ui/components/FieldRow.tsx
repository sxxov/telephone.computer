import { TextInput, View } from "react-native";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import { Icon } from "./Icon";
import { Text } from "./Text";

/** The label's column, so the fields of one list line up. */
const LABEL_WIDTH = 84;

export type FieldRowProps = {
  /** Names the field, shown beside it and spoken: "Name". */
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  /**
   * `phone`, `code`, `name` and `email` set the keyboard and the autofill
   * hint; `title` names a thing, such as a Space: words start with capitals,
   * and no autofill offers the person's own name.
   */
  kind?: "text" | "name" | "phone" | "code" | "secret" | "email" | "title";
  maxLength?: number;
  /** The label above the field, for a long label; beside it by default. */
  stacked?: boolean;
  /** The keyboard's return key finishes the field. */
  onSubmit?: () => void;
  /** What the return key says: "done" by default, or "send" for a field that adds what is typed. */
  submitKey?: "done" | "send";
  /** A glyph before a stacked field: Mail for an address. */
  icon?: IconName;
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
  email: {
    keyboardType: "email-address",
    autoCapitalize: "none",
    autoCorrect: false,
    autoComplete: "email",
    textContentType: "emailAddress",
  },
  title: { autoCapitalize: "words" },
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
  const withIcon = stacked && props.icon !== undefined;
  const input = (
    <TextInput
      accessibilityLabel={props.label}
      editable={!disabled}
      maxFontSizeMultiplier={type.maxFontSizeMultiplier}
      maxLength={props.maxLength}
      onChangeText={props.onChangeText}
      onSubmitEditing={props.onSubmit}
      placeholder={props.placeholder}
      placeholderTextColor={theme.tokens.mutedForeground}
      returnKeyType={
        props.onSubmit === undefined ? "default" : (props.submitKey ?? "done")
      }
      selectionColor={theme.tokens.primary}
      style={{
        flex: stacked && !withIcon ? undefined : 1,
        minWidth: 0,
        minHeight: stacked ? theme.size.row - theme.space.xl : theme.size.row,
        padding: 0,
        fontSize: type.fontSize,
        color: theme.tokens[disabled ? "disabledForeground" : "foreground"],
      }}
      value={props.value}
      {...KINDS[props.kind ?? "text"]}
    />
  );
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
          color={stacked ? "mutedForeground" : "foreground"}
        >
          {props.label}
        </Text>
      </View>
      {withIcon && props.icon !== undefined ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.sm,
          }}
        >
          <Icon name={props.icon} size={20} color="mutedForeground" />
          {input}
        </View>
      ) : (
        input
      )}
    </View>
  );
}
