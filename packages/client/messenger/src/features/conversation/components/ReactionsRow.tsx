import { Pressable, View } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import type { Layout } from "../../../ui/components/layout";
import { Text } from "../../../ui/components/Text";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import { plainEmoji, type ReactionChoice } from "../reactions";

export type ReactionsRowProps = {
  choices: readonly ReactionChoice[];
  /** The emoji of the account's own reaction to the message, which shows picked; null when it has none. */
  own: string | null;
  onReact: (emoji: string) => void;
  layout?: Layout;
};

/**
 * The reactions above a pressed message (ui.md 3.3), in a pill of glass: one
 * tap reacts with that emoji, or takes it back when it is the account's own.
 * It shows only when the chat's source takes reactions.
 */
export function ReactionsRow(props: r<ReactionsRowProps>) {
  const theme = useTheme();
  if (props.choices.length === 0) return null;
  return (
    <GlassSurface
      tone="sheet"
      radius={theme.radius.capsule}
      layout={props.layout}
    >
      <View
        accessibilityRole="toolbar"
        accessibilityLabel="Reactions"
        style={{
          flexDirection: "row",
          padding: theme.space.xs,
          gap: theme.space.xs,
        }}
      >
        {props.choices.map((choice: r<ReactionChoice>) => {
          const picked =
            props.own !== null &&
            plainEmoji(props.own) === plainEmoji(choice.emoji);
          return (
            <Pressable
              key={choice.emoji}
              accessibilityRole="button"
              accessibilityLabel={`React with ${choice.label}`}
              accessibilityState={{ selected: picked }}
              onPress={() => props.onReact(choice.emoji)}
              style={{
                width: HIT_TARGET,
                height: HIT_TARGET,
                borderRadius: HIT_TARGET / 2,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: picked
                  ? theme.colors.tintContainer
                  : "transparent",
              }}
            >
              <Text role="title">{choice.emoji}</Text>
            </Pressable>
          );
        })}
      </View>
    </GlassSurface>
  );
}
