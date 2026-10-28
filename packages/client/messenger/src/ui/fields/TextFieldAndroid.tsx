import {
  Icon as ComposeIcon,
  IconButton,
  Row,
  TextField as ComposeField,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  padding,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import { useGroupDrawsLine } from "../lists/native/fieldLine";
import { androidColor } from "../primitives/nativeModifiers";
import type { Action } from "../primitives/vocabulary";
import { useNativeSymbol } from "../symbols";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { textFieldColors } from "./colors";
import { useFieldText } from "./fieldText";
import { KINDS } from "./kinds";
import type { FieldPicker, TextFieldProps } from "./types";

/** The action at the field's end: Material's icon button with its glyph, or a text button with its label. */
function Trailing(props: r<{ action: Action; field: boolean }>) {
  const { action } = props;
  const symbol = useNativeSymbol(action.icon ?? "add", "iconButton", "primary");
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
        <ComposeIcon source={symbol.android} size={symbol.size} />
      )}
    </IconButton>
  );
}

/** The picker joined to the field's start (AD0-42): what it shows and the dropdown mark, one text button that opens it. */
function Picker(props: r<{ picker: FieldPicker; enabled: boolean }>) {
  const theme = useTheme();
  const { picker } = props;
  const mark = useNativeSymbol("down", "body", "secondary");
  return (
    <TextButton
      onClick={picker.onPress}
      enabled={props.enabled}
      modifiers={[semantics({ contentDescription: picker.accessibilityLabel })]}
    >
      <Row
        verticalAlignment="center"
        horizontalArrangement={{ spacedBy: theme.spacing[1] }}
      >
        <ComposeText color={androidColor(theme.color.text.primary)}>
          {picker.label}
        </ComposeText>
        {mark.android === null ? null : (
          <ComposeIcon source={mark.android} size={mark.size} />
        )}
      </Row>
    </TextButton>
  );
}

/**
 * Android: Material 3's filled text field on its group's raised segment
 * (AD0-71: one surface and one radius family on a form page, no outlined box
 * on the page), coloured from the roles (`textFieldColors`): its label,
 * placeholder, picker or prefix, trailing action, and the error state. Its
 * line (help, or what is wrong) is Material's supporting text under the
 * field's segment, which its group draws (AD0-109); a field outside a group
 * draws it itself. The kind sets the keyboard, the capitals and the autofill
 * content type.
 */
export function TextFieldAndroid(props: r<TextFieldProps>) {
  const theme = useTheme();
  const { text, report } = useFieldText(props.value, props.onChange);
  const grouped = useGroupDrawsLine();
  const kind = KINDS[props.kind ?? "text"].android;
  const line =
    props.error === undefined || props.error === ""
      ? props.supporting
      : props.error;
  const lineColor =
    props.error === undefined
      ? theme.color.text.secondary
      : theme.color.status.destructive;
  return (
    <ComposeField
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
      <ComposeField.Label>
        <ComposeText>{props.label}</ComposeText>
      </ComposeField.Label>
      {props.placeholder === undefined ? null : (
        <ComposeField.Placeholder>
          {/* The row title's size (body-large, 16 sp), as the value beside it is: Material's own placeholder drew a size smaller (UL-73-SPACE-4 New 4). */}
          <ComposeText style={nativeFont("rowTitle", "android")}>
            {props.placeholder}
          </ComposeText>
        </ComposeField.Placeholder>
      )}
      {props.leadingPicker === undefined ? null : (
        <ComposeField.LeadingIcon>
          <Picker
            picker={props.leadingPicker}
            enabled={props.disabled !== true}
          />
        </ComposeField.LeadingIcon>
      )}
      {props.prefix === undefined ? null : (
        <ComposeField.Prefix>
          {/* A dialling code reads apart from the number after it. */}
          <ComposeText modifiers={[padding(0, 0, theme.spacing[1], 0)]}>
            {props.prefix}
          </ComposeText>
        </ComposeField.Prefix>
      )}
      {props.trailingAction === undefined ? null : (
        <ComposeField.TrailingIcon>
          <Trailing
            action={props.trailingAction}
            field={props.disabled !== true}
          />
        </ComposeField.TrailingIcon>
      )}
      {grouped || line === undefined ? null : (
        <ComposeField.SupportingText>
          <ComposeText color={androidColor(lineColor)}>{line}</ComposeText>
        </ComposeField.SupportingText>
      )}
    </ComposeField>
  );
}
