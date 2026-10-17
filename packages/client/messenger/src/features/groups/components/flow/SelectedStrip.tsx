import { FlashList } from "@shopify/flash-list";
import { View, useWindowDimensions } from "react-native";
import { RemovableAvatar } from "../../../../ui/components/RemovableAvatar";
import { Text } from "../../../../ui/components/Text";
import type { Theme } from "../../../../ui/theme/theme";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import { chatTitle, shortName } from "../../chooser";
import { AVATAR_SIZE } from "../../../../ui/components/RemovableAvatar";

export type SelectedStripProps = {
  rows: readonly r<ChatListRow>[];
  onRemove: (row: r<ChatListRow>) => void;
};

/**
 * How tall the strip's row is: the avatar and the short name under it at the
 * text size the person chose, never a fixed box, so large text is not clipped.
 */
function stripHeight(theme: r<Theme>, fontScale: number): number {
  const caption = theme.type.caption;
  const scale = Math.min(fontScale, caption.maxFontSizeMultiplier);
  return (
    theme.space.sm + AVATAR_SIZE + theme.space.md + caption.lineHeight * scale
  );
}

/**
 * The chats chosen so far, as a row of avatars: tapping one takes it out.
 * With none chosen it says what to do instead.
 */
export function SelectedStrip(props: r<SelectedStripProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  if (props.rows.length === 0)
    return (
      <View
        style={{
          paddingHorizontal: theme.space.xl,
          paddingVertical: theme.space.lg,
        }}
      >
        <Text role="callout" color="mutedForeground">
          No chats selected yet. Pick at least one to continue.
        </Text>
      </View>
    );
  return (
    <View style={{ height: stripHeight(theme, fontScale) }}>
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
