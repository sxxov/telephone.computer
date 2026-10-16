import { FlashList } from "@shopify/flash-list";
import { View } from "react-native";
import { RemovableAvatar } from "../../../../ui/components/RemovableAvatar";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import { chatTitle, shortName } from "../../chooser";

/** The strip's height: an avatar, its name and the room around them. */
const HEIGHT = 84;

export type SelectedStripProps = {
  rows: readonly r<ChatListRow>[];
  onRemove: (row: r<ChatListRow>) => void;
};

/**
 * The chats chosen so far, as a row of avatars: tapping one takes it out.
 * With none chosen it says what to do instead, in the same height, so the
 * list below does not move.
 */
export function SelectedStrip(props: r<SelectedStripProps>) {
  const theme = useTheme();
  if (props.rows.length === 0)
    return (
      <View
        style={{
          height: HEIGHT,
          justifyContent: "center",
          paddingHorizontal: theme.space.xl,
        }}
      >
        <Text role="callout" color="labelSecondary">
          No chats selected yet. Pick at least one to continue.
        </Text>
      </View>
    );
  return (
    <View style={{ height: HEIGHT }}>
      <FlashList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={props.rows}
        keyExtractor={(row) => `${row.summary.network}:${row.chatKey}`}
        renderItem={({ item }) => (
          <View style={{ marginRight: theme.space.sm }}>
            <RemovableAvatar
              name={chatTitle(item)}
              seed={item.chatKey}
              network={item.summary.network}
              shortName={shortName(item)}
              onRemove={() => props.onRemove(item)}
            />
          </View>
        )}
        contentContainerStyle={{
          paddingHorizontal: theme.space.lg,
          paddingTop: theme.space.sm,
        }}
      />
    </View>
  );
}
