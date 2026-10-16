import { View } from "react-native";
import { Avatar } from "../../../../ui/components/Avatar";
import { CardRow } from "../../../../ui/components/CardRow";
import { ListRow } from "../../../../ui/components/ListRow";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import { chatSubtitle, chatTitle, type ChooserItem } from "../../chooser";

/**
 * One item of the chooser's list: a letter's header, or a chat as one row of
 * its letter's card (a flat list virtualizes row by row, so each row draws
 * its own part of the card).
 */
export function ChooserItemView(
  props: r<{
    item: ChooserItem;
    isSelected: (chatKey: string) => boolean;
    disabled: boolean;
    onToggle: (row: r<ChatListRow>) => void;
  }>,
) {
  const theme = useTheme();
  const { item } = props;
  if (item.kind === "letter")
    return (
      <View style={{ paddingHorizontal: theme.space.lg }}>
        <SectionHeader title={item.letter} />
      </View>
    );
  const { summary } = item.row;
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <CardRow position={item.position} inset="app">
        <ListRow
          title={chatTitle(item.row)}
          subtitle={chatSubtitle(item.row)}
          selected={props.isSelected(item.row.chatKey)}
          disabled={props.disabled}
          leading={
            <Avatar
              name={chatTitle(item.row)}
              seed={summary.chatKey}
              size={40}
              network={summary.network}
            />
          }
          onPress={() => props.onToggle(item.row)}
        />
      </CardRow>
    </View>
  );
}
