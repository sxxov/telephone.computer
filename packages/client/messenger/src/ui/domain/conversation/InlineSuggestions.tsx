import { IconButton } from "../../controls/IconButton";
import { Stack } from "../../primitives/Stack";
import { Surface } from "../../primitives/Surface";
import { Text } from "../../primitives/Text";

/** A suggested reply. */
type Suggestion = { key: string; text: string };

export type InlineSuggestionsProps = {
  suggestions: readonly Suggestion[];
  /** Puts a suggestion into the input; sending stays the person's (C104). */
  onFill: (key: string) => void;
  /** What the fill button says to a screen reader: "Use this reply". */
  fillLabel: string;
};

/** The suggested replies under a message. Its shape is UL-21's to settle. */
export function InlineSuggestions(props: r<InlineSuggestionsProps>) {
  return (
    <Stack gap="item">
      {props.suggestions.map((suggestion: r<Suggestion>) => (
        <Surface key={suggestion.key} level="raised" padding="item">
          <Stack direction="horizontal" gap="item" align="center">
            <Text textStyle="body" layout={{ flex: "fill" }}>
              {suggestion.text}
            </Text>
            <IconButton
              icon="insert"
              emphasis="tertiary"
              accessibilityLabel={props.fillLabel}
              onPress={() => props.onFill(suggestion.key)}
            />
          </Stack>
        </Surface>
      ))}
    </Stack>
  );
}
