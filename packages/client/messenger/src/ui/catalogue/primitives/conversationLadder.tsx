import type { ColorValue } from "react-native";
import { View } from "react-native";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { Variant } from "../Demo";

/** One step of a ladder, drawn: a fill with its name on it. */
function Step(props: r<{ fill: ColorValue; name: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        backgroundColor: props.fill,
        padding: theme.spacing[3],
        borderRadius: theme.radius.card,
      }}
    >
      <Text textStyle="supporting">{props.name}</Text>
    </View>
  );
}

/**
 * The conversation's ladder (OWN-4, T14): the same three steps in both looks, the lightest on top: the timeline's
 * canvas holds a bubble, which holds a reply (a suggestion, the quote of a message already replied to, the reply
 * sheet's rows). The caption sits on the canvas, in the secondary text colour, as "Yesterday" does.
 */
export function ConversationLadder() {
  const theme = useTheme();
  const { conversation } = theme.color.surface;
  return (
    <Variant name="Conversation: canvas, bubble, reply (the lightest on top, light and dark)">
      <View
        style={{
          backgroundColor: conversation.canvas,
          padding: theme.spacing[3],
          gap: theme.spacing[2],
          borderRadius: theme.radius.card,
        }}
      >
        <Text textStyle="caption" tone="secondary" align="center">
          Yesterday
        </Text>
        <View
          style={{
            backgroundColor: conversation.bubble,
            padding: theme.spacing[3],
            gap: theme.spacing[2],
            borderRadius: theme.radius.card,
          }}
        >
          <Text textStyle="body">
            Jom makan tengah hari lepas mesyuarat esok?
          </Text>
          <Step fill={conversation.reply} name="Reply: Boleh, jumpa di lobi" />
          <Step fill={conversation.reply} name="Reply: Maaf, saya ada janji" />
        </View>
      </View>
    </Variant>
  );
}

/** A bar strip: its tone and what it is. */
function Bar(props: r<{ fill: ColorValue; name: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: props.fill,
        padding: theme.spacing[3],
        minHeight: theme.size.control.button.large,
        justifyContent: "center",
      }}
    >
      <Text textStyle="caption">{props.name}</Text>
    </View>
  );
}

/**
 * An Android top app bar's tones (OWN-8): at rest it is its page's tone, and while content is under it it is one
 * step lighter than that page, in both looks (never darker, as light's was): a screen's, a sheet's, the conversation's.
 */
export function BarTones() {
  const theme = useTheme();
  const { screen, modal, conversation, bar } = theme.color.surface;
  const pairs = [
    ["Screen", screen.base, bar.screen],
    ["Sheet", modal.base, bar.modal],
    ["Conversation", conversation.canvas, bar.conversation],
  ] as const;
  return (
    <Variant name="Top bar: at rest, then while content is under it (one step lighter than its page)">
      <View style={{ gap: theme.spacing[2] }}>
        {pairs.map(([name, rest, scrolled]) => (
          <View key={name} style={{ flexDirection: "row" }}>
            <Bar fill={rest} name={`${name}, at rest`} />
            <Bar fill={scrolled} name={`${name}, scrolled`} />
          </View>
        ))}
      </View>
    </Variant>
  );
}
