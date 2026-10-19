import { MAX_REFINE_INSTRUCTION_LENGTH } from "@common/contracts/limits";
import { TextInput, View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { caretProps } from "../../../ui/components/caret";
import { Icon } from "../../../ui/components/Icon";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { BarButton } from "../../composer/components/ComposerView";
import type { AskState } from "../../suggestions/refinements";

export type AskFieldProps = {
  text: string;
  state: AskState;
  /** The field takes the keyboard as it appears (the composer's wand opened the sheet). */
  autoFocus: boolean;
  onChange: (text: string) => void;
  /** The keyboard's return key: ask now, without waiting for the pause. */
  onSubmit: () => void;
};

/** What the field says under itself: that an answer is coming, or why none came. */
function Note(props: r<{ state: AskState }>) {
  const { state } = props;
  if (state.status === "asking")
    return <ActivityLabel label="Asking…" role="caption" />;
  if (state.status !== "failed" || state.reason === null) return null;
  return (
    <View accessibilityLiveRegion="polite">
      <Text role="caption" color="mutedForeground">
        {state.reason}
      </Text>
    </View>
  );
}

/**
 * The sheet's "Ask…" field (C137), at its bottom: what the person types asks
 * for a reply written to it, sent once they pause (there is no button), and
 * the answer joins the suggestions above. It sits on a filled capsule inside
 * the sheet, with the wand that also opens it from the composer, and a clear
 * button once it has text.
 */
export function AskField(props: r<AskFieldProps>) {
  const theme = useTheme();
  const type = theme.type.body;
  return (
    <View style={{ gap: theme.space.xs }}>
      <View
        style={{
          minHeight: theme.size.hit,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingLeft: theme.space.md,
          borderRadius: theme.radius.capsule,
          backgroundColor: theme.tokens.muted,
        }}
      >
        <Icon name="wand" size={18} color="mutedForeground" />
        <TextInput
          accessibilityLabel="Ask for a reply"
          accessibilityHint="Suggests a reply as you type"
          testID="reply-ask"
          autoFocus={props.autoFocus}
          value={props.text}
          maxLength={MAX_REFINE_INSTRUCTION_LENGTH}
          maxFontSizeMultiplier={type.maxFontSizeMultiplier}
          onChangeText={props.onChange}
          onSubmitEditing={props.onSubmit}
          returnKeyType="search"
          placeholder="Ask…"
          placeholderTextColor={theme.tokens.mutedForeground}
          {...caretProps(theme)}
          style={{
            flex: 1,
            minWidth: 0,
            paddingVertical: theme.space.sm,
            paddingHorizontal: 0,
            fontSize: type.fontSize,
            lineHeight: type.lineHeight,
            color: theme.tokens.foreground,
          }}
        />
        {props.text === "" ? (
          <View style={{ width: theme.space.sm }} />
        ) : (
          <BarButton
            label="Clear"
            icon="close"
            onPress={() => props.onChange("")}
          />
        )}
      </View>
      <View style={{ paddingHorizontal: theme.space.md }}>
        <Note state={props.state} />
      </View>
    </View>
  );
}
