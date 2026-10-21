import {
  Icon as ComposeIcon,
  IconButton,
  OutlinedTextField,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  padding,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import { androidColor } from "../components/nativeModifiers";
import type { Action } from "../primitives/vocabulary";
import { useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { textFieldColors } from "./colors";
import { useFieldText } from "./fieldText";
import { KINDS } from "./kinds";
import type { TextFieldProps } from "./types";

/** The action at the field's end: Material's icon button with its glyph, or a text button with its label. */
function Trailing(props: r<{ action: Action; field: boolean }>) {
  const theme = useTheme();
  const { action } = props;
  const glyph = theme.size.icon.button.glyph;
  const symbol = useNativeSymbol(action.icon ?? "add", glyph, "foreground");
  const enabled =
    props.field && action.disabled !== true && action.busy !== true;
  const name = semantics({
    contentDescription: action.accessibilityLabel ?? action.label,
  });
  if (action.icon === undefined)
    return (
      <TextButton onClick={action.onPress} enabled={enabled} modifiers={[name]}>
        <ComposeText>{action.label}</ComposeText>
      </TextButton>
    );
  return (
    <IconButton onClick={action.onPress} enabled={enabled} modifiers={[name]}>
      {symbol.android === null ? null : (
        <ComposeIcon source={symbol.android} size={glyph} />
      )}
    </IconButton>
  );
}

/**
 * Android: Material 3's outlined text field, coloured from the roles
 * (`textFieldColors`): its label, placeholder, prefix, trailing action and
 * supporting line, and the error state. The kind sets the keyboard, the
 * capitals and the autofill content type.
 */
export function TextFieldAndroid(props: r<TextFieldProps>) {
  const theme = useTheme();
  const { text, report } = useFieldText(props.value, props.onChange);
  const kind = KINDS[props.kind ?? "text"].android;
  const line =
    props.error === undefined || props.error === ""
      ? props.supporting
      : props.error;
  return (
    <OutlinedTextField
      value={text}
      onValueChange={report}
      singleLine
      enabled={props.disabled !== true}
      isError={props.error !== undefined}
      {...(props.maxLength === undefined ? {} : { maxLength: props.maxLength })}
      keyboardOptions={{
        capitalization: kind.capitalization,
        keyboardType: kind.keyboard,
        imeAction: "done",
      }}
      // A handler of Done replaces the platform's own (closing the keyboard), so a field with nothing to go on to leaves it alone.
      {...(props.onSubmit === undefined
        ? {}
        : { keyboardActions: { onDone: props.onSubmit } })}
      colors={textFieldColors(theme)}
      modifiers={[
        fillMaxWidth(),
        ...(kind.content === null
          ? []
          : [semantics({ contentType: kind.content })]),
      ]}
    >
      <OutlinedTextField.Label>
        <ComposeText>{props.label}</ComposeText>
      </OutlinedTextField.Label>
      {props.placeholder === undefined ? null : (
        <OutlinedTextField.Placeholder>
          <ComposeText>{props.placeholder}</ComposeText>
        </OutlinedTextField.Placeholder>
      )}
      {props.prefix === undefined ? null : (
        <OutlinedTextField.Prefix>
          {/* A dialling code reads apart from the number after it. */}
          <ComposeText modifiers={[padding(0, 0, theme.spacing[1], 0)]}>
            {props.prefix}
          </ComposeText>
        </OutlinedTextField.Prefix>
      )}
      {props.trailingAction === undefined ? null : (
        <OutlinedTextField.TrailingIcon>
          <Trailing
            action={props.trailingAction}
            field={props.disabled !== true}
          />
        </OutlinedTextField.TrailingIcon>
      )}
      {line === undefined ? null : (
        <OutlinedTextField.SupportingText>
          <ComposeText
            color={androidColor(
              props.error === undefined
                ? theme.color.text.secondary
                : theme.color.status.destructive,
            )}
          >
            {line}
          </ComposeText>
        </OutlinedTextField.SupportingText>
      )}
    </OutlinedTextField>
  );
}
