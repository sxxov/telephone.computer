import {
  Button,
  HStack,
  Image,
  LabeledContent,
  Text,
  TextField,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityHint,
  accessibilityIdentifier,
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  keyboardType,
  onSubmit,
  submitLabel,
  textContentType,
  textInputAutocapitalization,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { useRef } from "react";
import { ICONS } from "../icons";
import { useGroupDrawsLine } from "../lists/native/fieldLine";
import { useGlyphBox } from "../primitives/iconSize";
import type { Action } from "../primitives/vocabulary";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { useFieldText } from "./fieldText";
import { KINDS } from "./kinds";
import type { FieldPicker, TextFieldProps } from "./types";

/** The field's own modifiers: how it is found, its keyboard, capitals, autofill, return key and state. */
function fieldModifiers(
  props: r<TextFieldProps>,
  submit: () => void,
): ModifierConfig[] {
  const kind = KINDS[props.kind ?? "text"].ios;
  return [
    // The field itself is found by its label: a tap on the row's label text does not focus it.
    accessibilityIdentifier(props.label),
    keyboardType(kind.keyboard),
    ...(kind.content === null ? [] : [textContentType(kind.content)]),
    textInputAutocapitalization(kind.capitalization),
    submitLabel("done"),
    disabledModifier(props.disabled === true),
    // VoiceOver reads what is wrong with the field after its name and value.
    ...(props.error === undefined || props.error === ""
      ? []
      : [accessibilityHint(props.error)]),
    // Always there, calling the latest handler: adding the modifier once the field has text (About You's name
    // turning valid) made SwiftUI draw a new field, which dropped the keyboard after the first letter (DR-09).
    onSubmit(submit),
  ];
}

/** The action at the field's end: its glyph at the icon button size, or its label, named either way. */
function Trailing(props: r<{ action: Action; field: boolean }>) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButton");
  const { action } = props;
  const blocked = action.disabled === true || action.busy === true;
  const tint = blocked ? theme.color.text.disabled : theme.color.text.primary;
  return (
    <Button
      onPress={action.onPress}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(blocked || !props.field),
        accessibilityLabel(action.accessibilityLabel ?? action.label),
      ]}
    >
      {action.icon === undefined ? (
        <Text
          modifiers={[
            font(nativeFont("body", "ios", { strong: true })),
            foregroundStyle(tint),
          ]}
        >
          {action.label}
        </Text>
      ) : (
        <Image
          systemName={ICONS[action.icon].ios}
          modifiers={[font({ size: glyph }), foregroundStyle(tint)]}
        />
      )}
    </Button>
  );
}

/**
 * The picker joined to the field's start (AD0-42): what it shows, then the
 * system picker's mark, in the label colour, one button that opens it.
 */
function Picker(props: r<{ picker: FieldPicker; disabled: boolean }>) {
  const theme = useTheme();
  const { picker } = props;
  const tint = props.disabled
    ? theme.color.text.disabled
    : theme.color.text.primary;
  return (
    <Button
      onPress={picker.onPress}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(props.disabled),
        accessibilityLabel(picker.accessibilityLabel),
      ]}
    >
      <HStack spacing={theme.spacing[1]}>
        <Text
          modifiers={[font(nativeFont("body", "ios")), foregroundStyle(tint)]}
        >
          {picker.label}
        </Text>
        <Image
          systemName={ICONS.down.ios}
          modifiers={[
            font(nativeFont("caption", "ios", { strong: true })),
            foregroundStyle(theme.color.text.tertiary),
          ]}
        />
      </HStack>
    </Button>
  );
}

/**
 * iOS: the system's labelled form row, the label and then SwiftUI's
 * `TextField`, read as one; a picker or a prefix before the field and an
 * action after it share the row. Disabled, its label and value take the
 * disabled label colour (AD0-58). Its line (help, or what is wrong, in red)
 * is its group's footer, the grouped form's one place for it (AD0-109); a
 * field outside a group draws it under itself in the footnote style.
 */
export function TextFieldIos(props: r<TextFieldProps>) {
  const theme = useTheme();
  const { text, report } = useFieldText(props.value, props.onChange);
  const grouped = useGroupDrawsLine();
  const submit = useRef(props.onSubmit);
  submit.current = props.onSubmit;
  const off = props.disabled === true;
  const ink = off ? theme.color.text.disabled : theme.color.text.primary;
  const field = (
    <TextField
      text={text}
      onTextChange={report}
      {...(props.placeholder === undefined
        ? {}
        : { placeholder: props.placeholder })}
      {...(props.maxLength === undefined ? {} : { maxLength: props.maxLength })}
      modifiers={[
        ...fieldModifiers(props, () => submit.current?.()),
        foregroundStyle(ink),
      ]}
    />
  );
  // An error with no words marks the field and colours its supporting line.
  const own =
    props.error === undefined || props.error === ""
      ? props.supporting
      : props.error;
  const line = grouped ? undefined : own;
  return (
    <VStack alignment="leading" spacing={theme.spacing[1]}>
      <LabeledContent
        label={props.label}
        modifiers={off ? [foregroundStyle(ink)] : []}
      >
        {/* One row shape whatever it holds: a field drawn in a new place loses its keyboard (DR-09). */}
        <HStack spacing={theme.spacing[2]}>
          {props.leadingPicker === undefined ? null : (
            <Picker picker={props.leadingPicker} disabled={off} />
          )}
          {props.prefix === undefined ? null : (
            <Text modifiers={[foregroundStyle(ink)]}>{props.prefix}</Text>
          )}
          {field}
          {props.trailingAction === undefined ? null : (
            <Trailing
              action={props.trailingAction}
              field={props.disabled !== true}
            />
          )}
        </HStack>
      </LabeledContent>
      {line === undefined ? null : (
        <Text
          modifiers={[
            font(nativeFont("caption", "ios")),
            foregroundStyle(
              props.error === undefined
                ? theme.color.text.secondary
                : theme.color.status.destructive,
            ),
          ]}
        >
          {line}
        </Text>
      )}
    </VStack>
  );
}
