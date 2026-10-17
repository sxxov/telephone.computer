import {
  Text as ComposeText,
  TextField as ComposeTextField,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { HStack, Text, TextField, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityLabel,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  keyboardType,
  multilineTextAlignment,
  onSubmit,
  submitLabel,
  textContentType,
  textInputAutocapitalization,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { useEffect, useRef } from "react";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { useTheme } from "../../../../ui/theme/useTheme";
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
 * The field reports each change; the app's own echo of it must not be written
 * back (a stale echo would undo what was typed since), so the texts the field
 * reported are remembered and only another value is written.
 */
function useFieldText(props: r<FormTextFieldProps>) {
  const text = useNativeState(props.value);
  const reported = useRef<Set<string>>(new Set([props.value]));
  useEffect(() => {
    if (reported.current.has(props.value)) return;
    reported.current = new Set([props.value]);
    text.set(props.value);
  }, [text, props.value]);
  return {
    text,
    report: (next: string) => {
      reported.current.add(next);
      props.onChange(next);
    },
  };
}

function IosField(props: r<FormTextFieldProps>) {
  const { tokens } = useTheme();
  const { text, report } = useFieldText(props);
  const kind = KINDS[props.kind].ios;
  const modifiers: ModifierConfig[] = [
    accessibilityLabel(props.label),
    multilineTextAlignment("trailing"),
    keyboardType(kind.keyboard),
    textContentType(kind.content),
    textInputAutocapitalization(kind.capitalization),
    submitLabel("done"),
    disabledModifier(props.disabled === true),
    ...(props.onSubmit === undefined ? [] : [onSubmit(props.onSubmit)]),
  ];
  return (
    <VStack alignment="leading" spacing={4}>
      <HStack spacing={12}>
        {/* The field carries the label for a screen reader, so the visible one is not read twice. */}
        <Text modifiers={[accessibilityHidden(true)]}>{props.label}</Text>
        <TextField
          text={text}
          onTextChange={report}
          placeholder={props.placeholder ?? props.label}
          {...(props.maxLength === undefined
            ? {}
            : { maxLength: props.maxLength })}
          modifiers={modifiers}
        />
      </HStack>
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
    <ComposeTextField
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
      // The row is the card's own colour: the field draws no container of its own.
      colors={fieldColors(tokens)}
      modifiers={[fillMaxWidth(), semantics({ contentType: kind.content })]}
    >
      <ComposeTextField.Label>
        <ComposeText>{props.label}</ComposeText>
      </ComposeTextField.Label>
      {props.placeholder !== undefined && (
        <ComposeTextField.Placeholder>
          <ComposeText>{props.placeholder}</ComposeText>
        </ComposeTextField.Placeholder>
      )}
      {props.supporting !== undefined && (
        <ComposeTextField.SupportingText>
          <ComposeText
            color={androidColor(
              props.error === true
                ? tokens.destructive
                : tokens.mutedForeground,
            )}
          >
            {props.supporting}
          </ComposeText>
        </ComposeTextField.SupportingText>
      )}
    </ComposeTextField>
  );
}

/**
 * A text field row of a native form (C132) for the name and the phone number:
 * SwiftUI's `TextField` after its label in a `Form` row on iOS, Material 3's
 * `TextField` with its label, supporting text and error state in the list on
 * Android. Its kind sets the keyboard, the capitals and the autofill hint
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
