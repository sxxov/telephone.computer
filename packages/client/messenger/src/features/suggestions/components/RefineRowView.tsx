import { MAX_REFINE_INSTRUCTION_LENGTH } from "@common/contracts/limits";
import { Pressable, TextInput, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { PillButton } from "../../../ui/components/PillButton";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { FilledRow } from "./FilledRow";

export type RefineRowViewProps = {
  /** The row is open as a prompt field; closed it is the "Refine with a prompt…" button. */
  open: boolean;
  instruction: string;
  /** A press of Refine is still being answered. */
  busy: boolean;
  /** How the last refinement went, in words; null when there is nothing to say. */
  status: string | null;
  onOpen: () => void;
  onInstruction: (text: string) => void;
  onRefine: () => void;
};

/** The closed row: the wand and "Refine with a prompt…", one filled row that is a full touch target high. */
function Closed(props: r<Pick<RefineRowViewProps, "onOpen">>) {
  const theme = useTheme();
  return (
    <FilledRow>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Refine with a prompt"
        onPress={props.onOpen}
        {...pressFeedback(
          theme,
          {
            minHeight: theme.size.hit,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.md - 2,
            paddingHorizontal: theme.space.lg,
          },
          { row: true },
        )}
      >
        <Icon name="wand" color="primary" />
        <Text role="body" strong color="primary">
          Refine with a prompt…
        </Text>
      </Pressable>
    </FilledRow>
  );
}

/** The open row: the wand, the prompt field and the Refine button, in the same filled row. */
function Prompt(props: r<RefineRowViewProps>) {
  const theme = useTheme();
  const type = theme.type.callout;
  return (
    <FilledRow>
      <View
        style={{
          minHeight: theme.size.hit,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.md - 2,
          paddingLeft: theme.space.lg,
          paddingRight: theme.space.xs,
        }}
      >
        <Icon name="wand" color="primary" />
        <TextInput
          accessibilityLabel="Refine prompt"
          autoFocus
          maxLength={MAX_REFINE_INSTRUCTION_LENGTH}
          maxFontSizeMultiplier={type.maxFontSizeMultiplier}
          onChangeText={props.onInstruction}
          onSubmitEditing={props.onRefine}
          placeholder="e.g. say I'll be 15 min late"
          placeholderTextColor={theme.tokens.mutedForeground}
          returnKeyType="done"
          selectionColor={theme.tokens.primary}
          value={props.instruction}
          style={{
            flex: 1,
            minWidth: 0,
            padding: 0,
            fontSize: type.fontSize,
            lineHeight: type.lineHeight,
            color: theme.tokens.foreground,
          }}
        />
        <PillButton
          variant="filled"
          label="Refine"
          disabled={props.busy}
          onPress={props.onRefine}
        />
      </View>
    </FilledRow>
  );
}

/**
 * The reply sheet's refine row: the wand button, which opens into a prompt
 * field with a Refine button, and under it how the last refinement went. It
 * only asks; the refined draft arrives in the composer and nothing is sent.
 */
export function RefineRowView(props: r<RefineRowViewProps>) {
  const theme = useTheme();
  return (
    <View accessibilityLabel="Refine reply" style={{ gap: theme.space.xs }}>
      {props.open ? <Prompt {...props} /> : <Closed onOpen={props.onOpen} />}
      {props.status !== null && (
        <View
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: theme.space.lg }}
        >
          <Text role="caption" color="mutedForeground">
            {props.status}
          </Text>
        </View>
      )}
    </View>
  );
}
