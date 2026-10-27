import { View } from "react-native";
import { Text } from "../../../primitives/Text";
import { CONVERSATION } from "../../../theme/conversation";
import { useTheme } from "../../../theme/useTheme";

/** One emoji reacted with on a message: how many people used it, and whether the person is one. */
export type ReactionCount = { emoji: string; count: number; mine: boolean };

/** What a screen reader says of the reactions: "Reactions: 👍 2, ❤️ 1". */
function spoken(reactions: readonly r<ReactionCount>[]): string {
  return `Reactions: ${reactions
    .map((reaction: r<ReactionCount>) =>
      reaction.count > 1
        ? `${reaction.emoji} ${String(reaction.count)}`
        : reaction.emoji,
    )
    .join(", ")}`;
}

/**
 * A message's reactions at rest (ui.md 3.2, C135): the emoji people reacted
 * with in one small capsule right under the bubble, with the total when more
 * than one reaction was given, as WhatsApp shows them. It rests on the page,
 * on the raised surface, which is lighter than the page in light and dark, and
 * overlaps nothing; the row reserves its room, so nothing moves when one
 * arrives.
 */
export function ReactionsMark(
  props: r<{ reactions: readonly ReactionCount[] }>,
) {
  const theme = useTheme();
  const given = props.reactions.filter(
    (reaction: r<ReactionCount>) => reaction.count > 0,
  );
  if (given.length === 0) return null;
  const total = given.reduce(
    (sum: number, reaction: r<ReactionCount>) => sum + reaction.count,
    0,
  );
  return (
    <View
      accessible
      accessibilityLabel={spoken(given)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[1],
        paddingHorizontal: theme.spacing[2],
        paddingVertical: CONVERSATION.reactions.padV,
        borderRadius: theme.radius.chip,
        backgroundColor: theme.color.surface.screen.raised,
      }}
    >
      <Text textStyle="caption">
        {given.map((reaction: r<ReactionCount>) => reaction.emoji).join("")}
      </Text>
      {total > 1 && (
        <Text textStyle="caption" tone="secondary">
          {String(total)}
        </Text>
      )}
    </View>
  );
}
