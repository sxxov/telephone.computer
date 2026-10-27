import { MAX_REFINE_INSTRUCTION_LENGTH } from "@common/contracts/limits";
import {
  Icon as ComposeIcon,
  IconButton as ComposeIconButton,
  Shape,
  Text as ComposeText,
  TextField as ComposeTextField,
  type TextFieldColors,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { TextField } from "@expo/ui/swift-ui";
import {
  accessibilityHint,
  accessibilityIdentifier,
  accessibilityLabel,
  onSubmit,
  submitLabel,
} from "@expo/ui/swift-ui/modifiers";
import { useRef } from "react";
import { View } from "react-native";
import { Icon } from "../../primitives/Icon";
import { NativeHost } from "../../primitives/NativeHost";
import { Spinner } from "../../feedback/Spinner";
import { IconButton } from "../../controls/IconButton";
import { Text } from "../../primitives/Text";
import type { ColorRoles } from "../../theme/palette";
import { useNativeSymbol } from "../../symbols";
import { useTheme } from "../../theme/useTheme";
import { useEchoedText } from "./echoedText";

/** Where the ask is: nothing asked, waiting for the pause, asking, or failed (with why, when it is known). */
type AskState = {
  status: "idle" | "waiting" | "asking" | "failed";
  reason: string | null;
};

export type AskFieldProps = {
  text: string;
  state: AskState;
  /** The field takes the keyboard as it appears (the composer's wand opened the sheet). */
  autoFocus: boolean;
  onChange: (text: string) => void;
  /** The keyboard's return key: ask now, without waiting for the pause. */
  onSubmit: () => void;
  /** The field took the keyboard (true) or let it go (false). */
  onFocus: (focused: boolean) => void;
};

const LABEL = "Ask for a reply";
const HINT = "Suggests a reply as you type";
const PLACEHOLDER = "Ask…";
/** M3's text field height. */
const FIELD = 56;

/**
 * What the field says under itself: that an answer is coming, or why none came. It is nothing while there is nothing
 * to say, so the field has no room reserved under it, and 8 from the field when there is (the field's own gap to its
 * status, as the sheet's rows keep from each other).
 */
function Note(props: r<{ state: AskState }>) {
  const theme = useTheme();
  const { state } = props;
  const words =
    state.status === "failed" && state.reason !== null ? state.reason : null;
  if (state.status !== "asking" && words === null) return null;
  return (
    <View style={{ paddingHorizontal: theme.spacing[3] }}>
      {state.status === "asking" ? (
        <Spinner label="Asking…" />
      ) : (
        <View accessibilityLiveRegion="polite">
          <Text textStyle="caption" tone="secondary">
            {words}
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * iOS: SwiftUI's `TextField` in the sheet's filled capsule, after the wand,
 * with the clear button once it has text. The return key reads Search.
 */
function IosAsk(props: r<AskFieldProps>) {
  const theme = useTheme();
  const field = useEchoedText(props.text, props.onChange);
  // Always there, calling the latest handler: a modifier added later makes SwiftUI draw a new field (DR-09).
  const submit = useRef(props.onSubmit);
  submit.current = props.onSubmit;
  return (
    <View
      style={{
        minHeight: theme.size.hit,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[2],
        paddingLeft: theme.spacing[3],
        borderRadius: theme.radius.control,
        backgroundColor: theme.color.surface.modal.inset,
      }}
    >
      <Icon name="wand" size="body" tone="secondary" />
      <NativeHost layout={{ flex: 1 }} matchContents={{ vertical: true }}>
        <TextField
          text={field.text}
          onTextChange={field.report}
          onFocusChange={props.onFocus}
          autoFocus={props.autoFocus}
          placeholder={PLACEHOLDER}
          maxLength={MAX_REFINE_INSTRUCTION_LENGTH}
          modifiers={[
            accessibilityLabel(LABEL),
            accessibilityHint(HINT),
            accessibilityIdentifier("reply-ask"),
            submitLabel("search"),
            onSubmit(() => submit.current()),
          ]}
        />
      </NativeHost>
      {props.text === "" ? (
        <View style={{ width: theme.spacing[2] }} />
      ) : (
        <IconButton
          icon="close"
          accessibilityLabel="Clear"
          emphasis="tertiary"
          onPress={() => props.onChange("")}
        />
      )}
    </View>
  );
}

/** Android: a filled field on the sheet's quiet fill, fully rounded, with no indicator line under it. */
function askColors(color: r<ColorRoles>): TextFieldColors {
  const clear = "transparent";
  return {
    focusedContainerColor: color.surface.screen.inset,
    unfocusedContainerColor: color.surface.screen.inset,
    focusedIndicatorColor: clear,
    unfocusedIndicatorColor: clear,
    disabledIndicatorColor: clear,
    focusedTextColor: color.text.primary,
    unfocusedTextColor: color.text.primary,
    focusedPlaceholderColor: color.text.secondary,
    unfocusedPlaceholderColor: color.text.secondary,
    focusedLeadingIconColor: color.text.secondary,
    unfocusedLeadingIconColor: color.text.secondary,
    focusedTrailingIconColor: color.text.secondary,
    unfocusedTrailingIconColor: color.text.secondary,
    cursorColor: color.accent.fill,
  };
}

/**
 * Android: Material 3's filled `TextField`, single line, as a pill: the wand
 * in its leading slot, a clear icon button in its trailing slot once it has
 * text, and the keyboard's Search action asking at once.
 */
function AndroidAsk(props: r<AskFieldProps>) {
  const { color } = useTheme();
  const field = useEchoedText(props.text, props.onChange);
  const wand = useNativeSymbol("wand", "body", "secondary");
  const close = useNativeSymbol("close", "iconButton", "secondary");
  return (
    <NativeHost matchContents={{ vertical: true }} minHeight={FIELD}>
      <ComposeTextField
        value={field.text}
        onValueChange={field.report}
        onFocusChanged={props.onFocus}
        autoFocus={props.autoFocus}
        singleLine
        maxLength={MAX_REFINE_INSTRUCTION_LENGTH}
        keyboardOptions={{ capitalization: "sentences", imeAction: "search" }}
        keyboardActions={{ onSearch: () => props.onSubmit() }}
        shape={Shape.Pill({})}
        colors={askColors(color)}
        modifiers={[
          fillMaxWidth(),
          semantics({ contentDescription: `${LABEL}. ${HINT}` }),
        ]}
      >
        <ComposeTextField.Placeholder>
          <ComposeText>{PLACEHOLDER}</ComposeText>
        </ComposeTextField.Placeholder>
        <ComposeTextField.LeadingIcon>
          {wand.android === null ? null : (
            <ComposeIcon source={wand.android} size={wand.size} />
          )}
        </ComposeTextField.LeadingIcon>
        {props.text !== "" && (
          <ComposeTextField.TrailingIcon>
            <ComposeIconButton
              onClick={() => props.onChange("")}
              modifiers={[semantics({ contentDescription: "Clear" })]}
            >
              {close.android === null ? null : (
                <ComposeIcon source={close.android} size={close.size} />
              )}
            </ComposeIconButton>
          </ComposeTextField.TrailingIcon>
        )}
      </ComposeTextField>
    </NativeHost>
  );
}

/**
 * The sheet's "Ask…" field (C137), at its bottom, as each platform's own text
 * field (DR-17, `14f85820`): SwiftUI's `TextField` on iOS, Material 3's
 * `TextField` on Android. What the person types asks for a reply written to
 * it, sent once they pause (there is no button), and the answer joins the
 * suggestions above. It tells the sheet when it takes or lets go of the
 * keyboard, so the composer gives way while the person asks.
 */
export function AskField(props: r<AskFieldProps>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.spacing[2] }}>
      {theme.platform === "ios" ? (
        <IosAsk {...props} />
      ) : (
        <AndroidAsk {...props} />
      )}
      <Note state={props.state} />
    </View>
  );
}
