import {
  FilledTonalButton,
  Host,
  Row,
  Shape,
  Surface,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { padding, semantics } from "@expo/ui/jetpack-compose/modifiers";
import type { Layout } from "../../../ui/components/layout";
import { androidColor } from "../../../ui/components/nativeModifiers";
import { useTheme } from "../../../ui/theme/useTheme";
import { plainEmoji, type ReactionChoice } from "../reactions";

export type ReactionsRowProps = {
  choices: readonly ReactionChoice[];
  /** The emoji of the account's own reaction to the message, which shows picked; null when it has none. */
  own: string | null;
  onReact: (emoji: string) => void;
  layout?: Layout;
};

/** The emoji's size in the row, in sp. */
const EMOJI_SIZE = 24;
/** The room inside the surface, around the row of buttons, in dp. */
const INSET = 4;

/**
 * The reactions above the selected message on Android (ui.md 3.3), on a
 * Material 3 surface, as Android messaging apps show them: one tap reacts with
 * that emoji, or takes it back when it is the account's own, which shows as a
 * tonal button. It shows only when the chat's source takes reactions. On iOS
 * the reactions are the context menu's palette instead.
 */
export function ReactionsRow(props: r<ReactionsRowProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  if (props.choices.length === 0) return null;
  return (
    <Host
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      matchContents
      style={props.layout}
    >
      <Surface
        shape={Shape.Pill({})}
        color={androidColor(tokens.popover)}
        tonalElevation={3}
        shadowElevation={3}
      >
        <Row
          verticalAlignment="center"
          modifiers={[padding(INSET, INSET, INSET, INSET)]}
        >
          {props.choices.map((choice: r<ReactionChoice>) => {
            const picked =
              props.own !== null &&
              plainEmoji(props.own) === plainEmoji(choice.emoji);
            const Button = picked ? FilledTonalButton : TextButton;
            return (
              <Button
                key={choice.emoji}
                onClick={() => props.onReact(choice.emoji)}
                colors={{
                  containerColor: androidColor(tokens.accent),
                  contentColor: androidColor(tokens.foreground),
                }}
                modifiers={[
                  semantics({
                    contentDescription: picked
                      ? `Remove ${choice.label} reaction`
                      : `React with ${choice.label}`,
                  }),
                ]}
              >
                <ComposeText style={{ fontSize: EMOJI_SIZE }}>
                  {choice.emoji}
                </ComposeText>
              </Button>
            );
          })}
        </Row>
      </Surface>
    </Host>
  );
}
