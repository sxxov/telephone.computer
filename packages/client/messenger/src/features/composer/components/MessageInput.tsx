import { TextInput } from "react-native";
import { caretProps } from "../../../ui/components/caret";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ComposerModel } from "../hooks/useComposer";

/** The field grows with what is typed, up to about six lines. */
const FIELD_MAX_HEIGHT = 140;

/**
 * The message field, the same text input on both platforms: it takes the
 * draft, is the one place text is typed, and is a full touch target high. Its
 * surface is the composer's (glass on iOS, a tonal surface on Android), which
 * wraps it.
 */
export function MessageInput(props: r<{ model: ComposerModel }>) {
  const theme = useTheme();
  const { model } = props;
  const type = theme.type.body;
  return (
    <TextInput
      accessibilityLabel="Message"
      testID="composer-input"
      multiline
      editable={model.sends}
      onChangeText={model.setText}
      placeholder={model.sends ? "Message" : "Sending is not available here"}
      placeholderTextColor={theme.tokens.mutedForeground}
      {...caretProps(theme)}
      value={model.text}
      style={{
        flex: 1,
        minHeight: theme.size.hit,
        maxHeight: FIELD_MAX_HEIGHT,
        paddingLeft: theme.space.lg,
        paddingVertical: (theme.size.hit - type.lineHeight) / 2,
        fontSize: type.fontSize,
        lineHeight: type.lineHeight,
        color: theme.tokens.foreground,
      }}
    />
  );
}
