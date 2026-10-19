import {
  Icon as ComposeIcon,
  IconButton,
  OutlinedTextField,
  Text as ComposeText,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, semantics } from "@expo/ui/jetpack-compose/modifiers";
import {
  Button,
  HStack,
  Image,
  Text,
  TextField,
  VStack,
} from "@expo/ui/swift-ui";
import {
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
} from "@expo/ui/swift-ui/modifiers";
import { useRef } from "react";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { fieldColors } from "../../../../ui/form/fieldColors";
import { useNativeSymbol } from "../../../../ui/symbols";
import { useTheme } from "../../../../ui/theme/useTheme";

export type EmailAddFieldProps = {
  /** Adds the typed address; the answer says whether it was taken, and the field empties when it was. */
  onAdd: (typed: string) => boolean;
  /** What was wrong with the last address, in words, or undefined. */
  error: string | undefined;
  /** An add is being sent (on a Space, where adding invites at once). */
  busy: boolean;
};

const LABEL = "Email";
const PLACEHOLDER = "name@example.com";
const ADD = "Add address";
const GLYPH = 24;

/** The field's text, which the field keeps itself, and a way to read and clear it. */
function useTyped() {
  const text = useNativeState("");
  const typed = useRef("");
  return {
    text,
    onChange: (next: string) => {
      typed.current = next;
    },
    take: (add: (typed: string) => boolean) => {
      if (typed.current.trim() === "" || !add(typed.current)) return;
      typed.current = "";
      text.set("");
    },
  };
}

/** iOS: a form row with the system's text field and a plus button at its end, as Contacts adds an address. */
function IosField(props: r<EmailAddFieldProps>) {
  const { tokens } = useTheme();
  const field = useTyped();
  const add = () => field.take(props.onAdd);
  return (
    <VStack alignment="leading" spacing={4}>
      <HStack spacing={12}>
        <TextField
          text={field.text}
          onTextChange={field.onChange}
          placeholder={PLACEHOLDER}
          modifiers={[
            accessibilityLabel(LABEL),
            keyboardType("email-address"),
            textContentType("emailAddress"),
            textInputAutocapitalization("never"),
            submitLabel("done"),
            onSubmit(add),
          ]}
        />
        <Button
          onPress={add}
          modifiers={[
            buttonStyle("plain"),
            disabledModifier(props.busy),
            accessibilityLabel(ADD),
          ]}
        >
          <Image
            systemName="plus.circle.fill"
            modifiers={[
              font({ size: GLYPH }),
              foregroundStyle(props.busy ? tokens.subtle : tokens.foreground),
            ]}
          />
        </Button>
      </HStack>
      {props.error !== undefined && (
        <Text
          modifiers={[
            font({ textStyle: "footnote" }),
            foregroundStyle(tokens.destructive),
          ]}
        >
          {props.error}
        </Text>
      )}
    </VStack>
  );
}

/** Android: Material's outlined field with an add icon button as its trailing icon, and the error under it. */
function AndroidField(props: r<EmailAddFieldProps>) {
  const { tokens } = useTheme();
  const field = useTyped();
  const symbol = useNativeSymbol("add", GLYPH, "foreground");
  const add = () => field.take(props.onAdd);
  return (
    <OutlinedTextField
      value={field.text}
      onValueChange={field.onChange}
      singleLine
      isError={props.error !== undefined}
      keyboardOptions={{
        capitalization: "none",
        keyboardType: "email",
        imeAction: "done",
      }}
      keyboardActions={{ onDone: add }}
      colors={fieldColors(tokens)}
      modifiers={[fillMaxWidth(), semantics({ contentType: "emailAddress" })]}
    >
      <OutlinedTextField.Label>
        <ComposeText>{LABEL}</ComposeText>
      </OutlinedTextField.Label>
      <OutlinedTextField.Placeholder>
        <ComposeText>{PLACEHOLDER}</ComposeText>
      </OutlinedTextField.Placeholder>
      <OutlinedTextField.TrailingIcon>
        <IconButton
          onClick={add}
          enabled={!props.busy}
          modifiers={[semantics({ contentDescription: ADD })]}
        >
          {symbol.android === null ? null : (
            <ComposeIcon source={symbol.android} size={GLYPH} />
          )}
        </IconButton>
      </OutlinedTextField.TrailingIcon>
      {props.error !== undefined && (
        <OutlinedTextField.SupportingText>
          <ComposeText color={androidColor(tokens.destructive)}>
            {props.error}
          </ComposeText>
        </OutlinedTextField.SupportingText>
      )}
    </OutlinedTextField>
  );
}

/**
 * The address field of the invite page (C137): "[email] [+]". The keyboard's Done adds too. Drawn with the
 * platform's own controls through `@expo/ui`; a candidate for the kit (DR-08).
 */
export function EmailAddField(props: r<EmailAddFieldProps>) {
  return useTheme().platform === "ios" ? (
    <IosField {...props} />
  ) : (
    <AndroidField {...props} />
  );
}
