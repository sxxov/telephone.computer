import { Pressable, View } from "react-native";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Icon } from "../../../../ui/components/Icon";
import { pressFeedback } from "../../../../ui/components/press";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";

/** M3's search bar: 56 dp tall, fully rounded, its leading icon 16 dp in and 16 dp before the text. */
const BAR = 56;

/**
 * Material 3's search bar on a page (ui.md 3.12; M3 search guidelines: a
 * search bar under the page title searches that view): the lighter tone on
 * the page's surfaceContainer, fully rounded, with the search icon and the
 * placeholder in onSurfaceVariant. It opens the system search in the top app
 * bar, where the person types, as Google's apps open their search view.
 */
export function SearchBarButton(
  props: r<{ placeholder: string; onPress: () => void }>,
) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: theme.space.lg,
        paddingBottom: theme.space.sm,
      }}
    >
      {/* The pill clips the ripple to its shape. */}
      <View
        style={{
          borderRadius: BAR / 2,
          overflow: "hidden",
          backgroundColor: theme.tokens.cardGrouped,
        }}
      >
        <Pressable
          accessibilityRole="search"
          accessibilityLabel={props.placeholder}
          onPress={props.onPress}
          {...pressFeedback(theme, {
            minHeight: BAR,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.lg,
            paddingHorizontal: theme.space.lg,
          })}
        >
          <Icon name="search" size={24} color="mutedForeground" />
          <View {...HIDDEN} style={{ flex: 1, minWidth: 0 }}>
            <Text role="body" color="mutedForeground" numberOfLines={1}>
              {props.placeholder}
            </Text>
          </View>
        </Pressable>
      </View>
    </View>
  );
}
