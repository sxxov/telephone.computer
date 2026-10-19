import {
  OutlinedTextField,
  Text as ComposeText,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { LabeledContent, Text, TextField, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityHint,
  accessibilityIdentifier,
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
import { useEffect, useRef } from "react";
import { androidColor } from "../components/nativeModifiers";
import { useTheme } from "../theme/useTheme";
import { fieldColors } from "./fieldColors";

/** What each kind of field asks the keyboard and the autofill for, on each platform. */
const KINDS = {
  name: {
    ios: { capitalization: "words", keyboard: "default", content: "name" },
    android: { capitalization: "words", keyboard: "text", content: "name" },
  },
  phone: {
    ios: {
      capitalization: "never",
      keyboard: "phone-pad",
      content: "telephoneNumber",
    },
    android: {
      capitalization: "none",
      keyboard: "phone",
      content: "tel-national",
    },
  },
} as const;

export type FormTextFieldProps = {
  /** The visible label, which names the field for a screen reader. */
  label: string;
  placeholder?: string;
  /**
   * The text the field shows. It is the person's own typing, which `onChange`
   * reports; a value the field did not report (a name restored after the app
   * was killed) is written to it.
   */
  value: string;
  onChange: (text: string) => void;
  /** Sets the keyboard, the capitals and the autofill hint. */
  kind: keyof typeof KINDS;
  maxLength?: number;
  /** The return key finishes the field; without it the key only closes the keyboard. */
  onSubmit?: () => void;
  /** A line under the field: what went wrong with it, when `error` is set. */
  supporting?: string;
  /** Material draws the field and its supporting line in the error colour; iOS the line in red. */
  error?: boolean;
  disabled?: boolean;
};

/**
 * The text a native field keeps for itself, kept in step with the app's value.
 * The field reports each change, and the app echoes each one back as its value:
 * an echo must not be written to the field (a stale one would undo what was
 * typed since), so the texts the field reported wait in a queue, and a value
 * that matches one is its echo, which takes it and every report before it off
 * the queue. Any other value, a reset to "" or to an earlier text included, is
 * the app's own and is written to the field.
 */
function useFieldText(props: r<FormTextFieldProps>) {
  const text = useNativeState(props.value);
  const waiting = useRef<string[]>([]);
  const shown = useRef(props.value);
  useEffect(() => {
    const echo = waiting.current.indexOf(props.value);
    if (echo >= 0) {
      waiting.current = waiting.current.slice(echo + 1);
      shown.current = props.value;
      return;
    }
    if (props.value === shown.current) return;
    shown.current = props.value;
    waiting.current = [];
    text.set(props.value);
  }, [text, props.value]);
  return {
    text,
    report: (next: string) => {
      waiting.current.push(next);
      props.onChange(next);
    },
  };
}

function IosField(props: r<FormTextFieldProps>) {
  const { tokens } = useTheme();
  const { text, report } = useFieldText(props);
  const submit = useRef(props.onSubmit);
  submit.current = props.onSubmit;
  const kind = KINDS[props.kind].ios;
  const modifiers: ModifierConfig[] = [
    // The field itself is found by its label: a tap on the row's label text does not focus it.
    accessibilityIdentifier(props.label),
    keyboardType(kind.keyboard),
    textContentType(kind.content),
    textInputAutocapitalization(kind.capitalization),
    submitLabel("done"),
    disabledModifier(props.disabled === true),
    // VoiceOver reads what is wrong with the field after its name and value.
    ...(props.error === true && props.supporting !== undefined
      ? [accessibilityHint(props.supporting)]
      : []),
    // Always there, calling the latest handler: adding the modifier once the field has text (About You's name
    // turning valid) made SwiftUI draw a new field, which dropped the keyboard after the first letter (DR-09).
    onSubmit(() => submit.current?.()),
  ];
  return (
    <VStack alignment="leading" spacing={4}>
      {/* The system's labelled row: the label, then the field, read as one. */}
      <LabeledContent label={props.label}>
        <TextField
          text={text}
          onTextChange={report}
          {...(props.placeholder === undefined
            ? {}
            : { placeholder: props.placeholder })}
          {...(props.maxLength === undefined
            ? {}
            : { maxLength: props.maxLength })}
          modifiers={modifiers}
        />
      </LabeledContent>
      {props.supporting !== undefined && (
        <Text
          modifiers={[
            font({ textStyle: "footnote" }),
            foregroundStyle(
              props.error === true
                ? tokens.destructive
                : tokens.mutedForeground,
            ),
          ]}
        >
          {props.supporting}
        </Text>
      )}
    </VStack>
  );
}

function AndroidField(props: r<FormTextFieldProps>) {
  const { tokens } = useTheme();
  const { text, report } = useFieldText(props);
  const kind = KINDS[props.kind].android;
  return (
    <OutlinedTextField
      value={text}
      onValueChange={report}
      singleLine
      enabled={props.disabled !== true}
      isError={props.error === true}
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
      // The field is outlined on the page, so it fills nothing of its own.
      colors={fieldColors(tokens)}
      modifiers={[fillMaxWidth(), semantics({ contentType: kind.content })]}
    >
      <OutlinedTextField.Label>
        <ComposeText>{props.label}</ComposeText>
      </OutlinedTextField.Label>
      {props.placeholder !== undefined && (
        <OutlinedTextField.Placeholder>
          <ComposeText>{props.placeholder}</ComposeText>
        </OutlinedTextField.Placeholder>
      )}
      {props.supporting !== undefined && (
        <OutlinedTextField.SupportingText>
          <ComposeText
            color={androidColor(
              props.error === true
                ? tokens.destructive
                : tokens.mutedForeground,
            )}
          >
            {props.supporting}
          </ComposeText>
        </OutlinedTextField.SupportingText>
      )}
    </OutlinedTextField>
  );
}

/**
 * A text field row of a native form (C132) for the name and the phone number:
 * SwiftUI's `TextField` after its label in a `LabeledContent` row of a `Form`
 * on iOS, Material 3's outlined `TextField` with its label, supporting text and
 * error state in the list on Android (a `FormSection` of `fields`, which draws
 * no card around them). Its kind sets the keyboard, the capitals and the autofill hint
 * (`textContentType` on iOS, a content type on Android), as the field it
 * replaces did.
 */
export function FormTextField(props: r<FormTextFieldProps>) {
  return useTheme().platform === "ios" ? (
    <IosField {...props} />
  ) : (
    <AndroidField {...props} />
  );
}
