import { View } from "react-native";
import { Icon } from "../../../../ui/components/Icon";
import { Text } from "../../../../ui/components/Text";
import type { IconName } from "../../../../ui/icons";
import { useTheme } from "../../../../ui/theme/useTheme";

/**
 * Android: a note on the page under a form, in place of a card: its glyph in
 * onSurfaceVariant, 24 dp, with bodyMedium words beside it, 16 dp in from the
 * group's edge so it lines up with the rows' text (ui.md 1.10). It is what a
 * Material form says as supporting text, such as what sharing a Space's chats
 * means; the glyph is decoration. A native form hosts it in `FormPlain`.
 */
export function PlainNote(props: r<{ icon: IconName; text: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        gap: theme.space.md,
        paddingHorizontal: theme.space.lg,
        paddingTop: theme.space.lg,
      }}
    >
      <Icon name={props.icon} size={24} color="mutedForeground" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role="callout" color="mutedForeground">
          {props.text}
        </Text>
      </View>
    </View>
  );
}
