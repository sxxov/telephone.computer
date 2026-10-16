import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type SearchCapsuleProps = {
  /** The placeholder it shows, and what a screen reader says: "Search messages and memories". */
  label: string;
  /** It opens search; it takes no typing itself. */
  onPress: () => void;
  layout?: Layout | undefined;
};

/**
 * A search field that opens the search screen: a quiet 44 pt capsule on iOS,
 * a Material 3 search bar of 56 pt on Android, with the Search icon and the
 * placeholder in the secondary colour.
 */
export function SearchCapsule(props: r<SearchCapsuleProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const height = ios ? 44 : 56;
  return (
    <View
      style={[
        {
          height,
          borderRadius: height / 2,
          backgroundColor: theme.colors.fill,
          overflow: "hidden",
        },
        props.layout,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        onPress={props.onPress}
        {...pressFeedback(theme, {
          height,
          flexDirection: "row",
          alignItems: "center",
          gap: ios ? theme.space.sm : theme.space.lg,
          paddingHorizontal: theme.space.lg,
        })}
      >
        <Icon name="search" size={ios ? 20 : 24} color="labelSecondary" />
        <Text role="body" color="labelSecondary" numberOfLines={1}>
          {props.label}
        </Text>
      </Pressable>
    </View>
  );
}
