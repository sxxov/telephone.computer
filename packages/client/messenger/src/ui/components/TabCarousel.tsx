import { Pressable, ScrollView, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { badgeCap } from "../../lib/format/badge";
import { Badge } from "./Badge";
import { GlassIconButton } from "./GlassIconButton";
import { Icon } from "./Icon";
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

/** An iOS tab's capsule is this much shorter than the touch target around it, which is the theme's hit size. */
const IOS_CAPSULE_INSET = 8;

/**
 * An Android tab's unread count sits beside its label, raised to the label's
 * top: this far down from the tab's top and this far after the label. It is
 * laid out beside the label rather than floated over its corner, so a short
 * label ("All") never squeezes a two-digit count into an ellipsis.
 */
const BADGE_TOP = 8;
const BADGE_AFTER = 2;

/** What a screen reader says for a tab: its name, and its unread count when it has one. */
function tabLabel(tab: r<Tab>): string {
  const count = tab.count ?? 0;
  return count > 0 ? `${tab.label}, ${badgeCap(count)} unread` : tab.label;
}

type TabItemProps = {
  tab: Tab;
  selected: boolean;
  onSelect: (key: string) => void;
};

/**
 * An iOS tab: a capsule, filled in the tonal tint when it is the selected one,
 * with the unread count after the name. The capsule is shorter than the touch
 * target around it, and the whole target dims while pressed.
 */
function IosTab(props: r<TabItemProps>) {
  const theme = useTheme();
  const count = props.tab.count ?? 0;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={tabLabel(props.tab)}
      onPress={() => props.onSelect(props.tab.key)}
      {...pressFeedback(theme, {
        height: theme.size.hit,
        justifyContent: "center",
      })}
    >
      <View
        style={{
          height: theme.size.hit - IOS_CAPSULE_INSET,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingHorizontal: theme.space.lg,
          borderRadius: theme.radius.capsule,
          backgroundColor: props.selected ? theme.tokens.secondary : undefined,
        }}
      >
        <Text
          role="callout"
          strong
          color={props.selected ? "foreground" : "mutedForeground"}
          numberOfLines={1}
        >
          {props.tab.label}
        </Text>
        {count > 0 && <Badge count={count} size="compact" />}
      </View>
    </Pressable>
  );
}

/**
 * An Android tab, from the Material 3 scrollable tab row: the label in the
 * tab type, a 3 dp indicator under the label of the selected one, and the
 * unread count after the label, raised to its top as Material's `BadgedBox`
 * places it, with the ripple of a pressed tab. The label and the count are
 * laid out side by side, so the count always has its own room.
 */
function AndroidTab(props: r<TabItemProps>) {
  const theme = useTheme();
  const count = props.tab.count ?? 0;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={tabLabel(props.tab)}
      onPress={() => props.onSelect(props.tab.key)}
      {...pressFeedback(theme, {
        height: theme.size.hit,
        flexDirection: "row",
        paddingHorizontal: theme.space.lg,
      })}
    >
      <View style={{ justifyContent: "center" }}>
        <Text
          role="tab"
          strong={props.selected}
          color={props.selected ? "foreground" : "mutedForeground"}
          numberOfLines={1}
        >
          {props.tab.label}
        </Text>
        {props.selected && (
          <View
            {...HIDDEN}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: 3,
              borderTopLeftRadius: 3,
              borderTopRightRadius: 3,
              backgroundColor: theme.tokens.primary,
            }}
          />
        )}
      </View>
      {count > 0 && (
        <View style={{ paddingTop: BADGE_TOP, paddingLeft: BADGE_AFTER }}>
          <Badge count={count} size="compact" />
        </View>
      )}
    </Pressable>
  );
}

/**
 * iOS: the round button after the tabs, a capsule's height in the tabs' quiet
 * fill with the plus in it. The row is content under the large title, so the
 * button is not glass (ui.md 6.2, 6.5; DR-09: it was a glass circle); its
 * touch target is the full hit size.
 */
function IosAddTab(props: r<{ label: string; onPress: () => void }>) {
  const theme = useTheme();
  const circle = theme.size.hit - IOS_CAPSULE_INSET;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      {...pressFeedback(theme, {
        width: theme.size.hit,
        height: theme.size.hit,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <View
        style={{
          width: circle,
          height: circle,
          borderRadius: circle / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: theme.tokens.secondary,
        }}
      >
        <Icon name="add" size={18} color="foreground" />
      </View>
    </Pressable>
  );
}

/**
 * The tabs that switch a list: capsule tabs on iOS (the selected one filled),
 * Material scrollable tabs with an indicator on Android. The row scrolls
 * sideways edge to edge, and ends with the optional round button.
 *
 * @deprecated Replaced by the kit's `ChipBar` (Spaces are pills, §0 R-7) (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function TabCarousel(props: r<TabCarouselProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const TabView = ios ? IosTab : AndroidTab;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // A sideways drag on the row scrolls the row, and is not the page's swipe
      // between tabs (`useTabSwipe`): the row asks to be the responder first, so
      // a drag that starts on it never reaches the page's swipe.
      onMoveShouldSetResponder={() => true}
      accessibilityRole="tablist"
      accessibilityLabel={props.label}
      // A horizontal scroll view grows to share a column's spare height with the list under it:
      // the row is as tall as its tabs and no taller.
      style={{ flexGrow: 0 }}
      contentContainerStyle={{
        alignItems: "center",
        gap: ios ? theme.space.sm : 0,
        paddingLeft: ios ? theme.space.lg : 0,
        paddingRight: ios ? theme.space.lg : theme.space.sm,
      }}
    >
      {props.tabs.map((tab: r<Tab>) => (
        <TabView
          key={tab.key}
          tab={tab}
          selected={tab.key === props.selected}
          onSelect={props.onSelect}
        />
      ))}
      {props.trailing !== undefined &&
        (ios ? (
          <IosAddTab
            label={props.trailing.label}
            onPress={props.trailing.onPress}
          />
        ) : (
          <GlassIconButton
            icon="newGroup"
            size="small"
            label={props.trailing.label}
            onPress={props.trailing.onPress}
          />
        ))}
    </ScrollView>
  );
}
