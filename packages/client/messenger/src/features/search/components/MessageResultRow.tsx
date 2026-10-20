import { Pressable, View } from "react-native";
import { chatTitle } from "../../../lib/names";
import { networkLabel } from "../../../lib/network";
import { Avatar } from "../../../ui/components/Avatar";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useListSurface } from "../../../ui/theme/surface";
import { useTheme } from "../../../ui/theme/useTheme";
import { formatTimeOrDay } from "../../../lib/format";
import { messageText } from "../../chats/format";
import type { SearchRow } from "../merge";
import { snippetParts } from "../snippet";

export type MessageResultRowProps = {
  row: SearchRow;
  /** The words searched for, marked in the snippet. */
  query: string;
  /** The time the row is drawn at, for its time label. */
  now: number;
  onOpen: (row: r<SearchRow>) => void;
};

/**
 * One matching message in Search: its chat's avatar and name, when it was
 * sent, and a one-line snippet with the searched words in bold. It opens the
 * chat.
 */
export function MessageResultRow(props: r<MessageResultRowProps>) {
  const theme = useTheme();
  const ring = useListSurface().look === "grouped" ? "cardGrouped" : "card";
  const { match, network } = props.row;
  const chat = chatTitle(match);
  const sent = formatTimeOrDay(match.event.sentAt, { now: props.now });
  const text = messageText(match.event);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${chat}, ${networkLabel(network)}${sent === "" ? "" : `, ${sent}`}. ${text}`}
      accessibilityHint="Opens the chat"
      onPress={() => props.onOpen(props.row)}
      {...pressFeedback(
        theme,
        {
          flexDirection: "row",
          alignItems: "flex-start",
          gap: theme.space.md,
          paddingHorizontal: theme.space.lg,
          paddingVertical: theme.space.md,
        },
        { row: true },
      )}
    >
      <Avatar
        name={chat}
        size={40}
        seed={match.chatKey}
        network={network}
        // Android: the badge's ring is the segment's colour, so it reads as cut out of it.
        {...(theme.platform === "android" ? { ring } : {})}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: theme.space.sm,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text role="headline" numberOfLines={1}>
              {chat}
            </Text>
          </View>
          <Text role="caption" color="mutedForeground">
            {sent}
          </Text>
        </View>
        <Text role="callout" color="mutedForeground" numberOfLines={1}>
          {snippetParts(text, props.query).map(
            (part: r<{ text: string; match: boolean }>, index: number) =>
              part.match ? (
                <Text key={index} role="callout" strong>
                  {part.text}
                </Text>
              ) : (
                part.text
              ),
          )}
        </Text>
      </View>
    </Pressable>
  );
}
