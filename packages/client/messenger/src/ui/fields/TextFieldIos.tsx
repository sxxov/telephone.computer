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
  contentShape,
  disabled as disabledModifier,
  font,
  frame,
  foregroundStyle,
  keyboardType,
  onSubmit,
  padding,
  shapes,
  submitLabel,
  textContentType,
  textInputAutocapitalization,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { useRef, type ReactNode } from "react";
import type { ColorValue } from "react-native";
import { iosGlass } from "../controls/native/iosGlass";
import { ICONS, type IconName } from "../icons";
import { useGroupDrawsLine } from "../lists/native/fieldLine";
import { useGlyphBox } from "../primitives/iconSize";
import type { Action } from "../primitives/vocabulary";
import { trailingFont } from "../symbols";
import type { Theme } from "../theme/theme";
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

/** The share of the trailing role's box a field's "+" is drawn at, so its ink is about 0.6 em. */
const PLUS_SHARE = 0.92;

/**
 * The action at the field's end: its glyph as a subordinate mark (the trailing size and weight, in the secondary tone,
 * C147-3 New C), or its label, named either way.
 */
function Trailing(props: r<{ action: Action; field: boolean }>) {
  const theme = useTheme();
  // The trailing role's box is the share of an em that draws an arrow's ink at 0.6 em; a plus fills more of its box than an
  // arrow does (a Simulator measure: 0.65 em at the role's size), so it takes a little less (T15).
  const glyph = useGlyphBox("trailing") * PLUS_SHARE;
  const { action } = props;
  const blocked = action.disabled === true || action.busy === true;
  const tint = blocked ? theme.color.text.disabled : theme.color.text.primary;
  // The mark of an action that cannot be pressed is drawn as the picture it is, never as a disabled button: the system dims a
  // disabled button's content once more, so the thin plus read a step fainter than the field's own placeholder (C147-4 New G).
  // It takes the placeholder's role (the tertiary label) in both looks, and the stroke the mark always has.
  const mark = (icon: IconName, tint: r<ColorValue>) => (
    <Image
      systemName={ICONS[icon].ios}
      modifiers={[
        trailingFont(glyph),
        foregroundStyle(tint),
        // The mark is small; the touch target is not: as wide as a control, the mark at its end.
        frame({ minWidth: theme.size.hit, alignment: "trailing" }),
        contentShape(shapes.rectangle()),
      ]}
    />
  );
  if (blocked && action.icon !== undefined)
    return (
      <HStack
        modifiers={[
          accessibilityLabel(action.accessibilityLabel ?? action.label),
        ]}
      >
        {mark(action.icon, theme.color.text.tertiary)}
      </HStack>
    );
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
        mark(action.icon, theme.color.text.secondary)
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

/** The row's content: a joined picker or a prefix, the field, and the action at its end. One shape whatever it holds: a field drawn in a new place loses its keyboard (DR-09). */
function FieldContent(
  props: r<{ field: TextFieldProps; ink: ColorValue; children: ReactNode }>,
) {
  const theme = useTheme();
  const { field } = props;
  return (
    <HStack spacing={theme.spacing[2]}>
      {field.leadingPicker === undefined ? null : (
        <Picker
          picker={field.leadingPicker}
          disabled={field.disabled === true}
        />
      )}
      {field.prefix === undefined ? null : (
        <Text modifiers={[foregroundStyle(props.ink)]}>{field.prefix}</Text>
      )}
      {props.children}
      {field.trailingAction === undefined ? null : (
        <Trailing
          action={field.trailingAction}
          field={field.disabled !== true}
        />
      )}
    </HStack>
  );
}

/** The field's line under it, in the footnote style: red when it says what is wrong. */
function Line(props: r<{ text: string; error: boolean }>) {
  const theme = useTheme();
  return (
    <Text
      modifiers={[
        font(nativeFont("caption", "ios")),
        foregroundStyle(
          props.error
            ? theme.color.status.destructive
            : theme.color.text.secondary,
        ),
      ]}
    >
      {props.text}
    </Text>
  );
}

/**
 * The field's one surface (C147, §0 R-3): the system's regular glass in a capsule at the row's height, the field's own
 * words inside it at the form's margin. The group draws no row plate behind it (`IosSection` clears it for a group of
 * fields), so the capsule is the field and nothing sits around it.
 */
function capsuleModifiers(theme: r<Theme>): ModifierConfig[] {
  return [
    padding({ horizontal: theme.spacing[4], vertical: theme.spacing[1.5] }),
    frame({ minHeight: theme.size.control.search }),
    ...iosGlass({ outline: "capsule", interactive: false }),
  ];
}

/**
 * iOS: the system's labelled form row, the label (in the secondary tone) and then SwiftUI's
 * `TextField`, all inside one glass capsule (C147), read as one; a prefix before the field and an action after it
 * share the capsule. A joined picker (a phone number's country) leads the row
 * instead, then the field with the label as its placeholder, the order
 * Android draws (AD1-5). Disabled, its label and value take the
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
  // A field with a joined picker has no label of its own: its words are the placeholder (AD1-5).
  const hint =
    props.placeholder ??
    (props.leadingPicker === undefined ? undefined : props.label);
  const field = (
    <TextField
      text={text}
      onTextChange={report}
      {...(hint === undefined ? {} : { placeholder: hint })}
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
  const capsule = capsuleModifiers(theme);
  return (
    <VStack alignment="leading" spacing={theme.spacing[1]}>
      {/* A joined picker leads the row, as on Android, and the label is the field's placeholder (AD1-5): the page's title says what it is. */}
      {props.leadingPicker === undefined ? (
        <LabeledContent
          label={props.label}
          modifiers={[
            // The label leads inside the capsule in the secondary tone; the field and its prefix keep their own ink.
            foregroundStyle(off ? ink : theme.color.text.secondary),
            ...capsule,
          ]}
        >
          <FieldContent field={props} ink={ink}>
            {field}
          </FieldContent>
        </LabeledContent>
      ) : (
        <HStack modifiers={capsule}>
          <FieldContent field={props} ink={ink}>
            {field}
          </FieldContent>
        </HStack>
      )}
      {line === undefined ? null : (
        <Line text={line} error={props.error !== undefined} />
      )}
    </VStack>
  );
}
