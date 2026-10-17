import { Pressable, ScrollView, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Badge, badgeCount } from "./Badge";
import { GlassIconButton } from "./GlassIconButton";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type Tab = {
  key: string;
  label: string;
  /** Unread items in the tab; zero shows no badge. */
  count?: number;
};

export type TabCarouselProps = {
  tabs: readonly Tab[];
  selected: string;
  onSelect: (key: string) => void;
  /** Names the tab list for screen readers: "Chat views". */
  label: string;
  /** A round button after the last tab, such as "New Space": Plus on iOS, the New Space icon on Android. */
  trailing?: { label: string; onPress: () => void };
};

/** iOS tabs sit 36 pt apart, and a tab's badge hangs past its text. */
const IOS_GAP = 36;
const IOS_BADGE_RIGHT = -18;

function TabItem(
  props: r<{ tab: Tab; selected: boolean; onSelect: (key: string) => void }>,
) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const count = props.tab.count ?? 0;
  const height = theme.size.hit;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={
        count > 0
          ? `${props.tab.label}, ${badgeCount(count)} unread`
          : props.tab.label
      }
      onPress={() => props.onSelect(props.tab.key)}
      {...pressFeedback(theme, {
        height,
        justifyContent: "center",
        paddingHorizontal: ios ? 0 : theme.space.lg,
      })}
    >
      <Text
        role="tab"
        strong={!ios && props.selected}
        color={props.selected ? "label" : "labelSecondary"}
        numberOfLines={1}
      >
        {props.tab.label}
      </Text>
      {count > 0 && (
        <View
          style={{
            position: "absolute",
            top: ios ? 2 : 6,
            right: ios ? IOS_BADGE_RIGHT : 3,
          }}
        >
          <Badge count={count} size="compact" />
        </View>
      )}
      {!ios && props.selected && (
        <View
          {...HIDDEN}
          style={{
            position: "absolute",
            left: theme.space.lg,
            right: theme.space.lg,
            bottom: 0,
            height: 3,
            borderTopLeftRadius: 3,
            borderTopRightRadius: 3,
            backgroundColor: theme.colors.tint,
          }}
        />
      )}
    </Pressable>
  );
}

/**
 * The tabs that switch a list: 28 pt bold text tabs on iOS (the selected one
 * in the label colour, no underline), small Material tabs with an indicator on
 * Android. Unread counts hang off a tab's top-right corner. The row scrolls
 * sideways edge to edge.
 */
export function TabCarousel(props: r<TabCarouselProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      accessibilityLabel={props.label}
      contentContainerStyle={{
        alignItems: "center",
        gap: ios ? IOS_GAP : 0,
        paddingLeft: ios ? theme.space.xl : 0,
        paddingRight: ios ? theme.space.xl : theme.space.sm,
      }}
    >
      {props.tabs.map((tab: r<Tab>) => (
        <TabItem
          key={tab.key}
          tab={tab}
          selected={tab.key === props.selected}
          onSelect={props.onSelect}
        />
      ))}
      {props.trailing !== undefined && (
        <GlassIconButton
          icon={ios ? "add" : "newGroup"}
          size="small"
          label={props.trailing.label}
          onPress={props.trailing.onPress}
        />
      )}
    </ScrollView>
  );
}
