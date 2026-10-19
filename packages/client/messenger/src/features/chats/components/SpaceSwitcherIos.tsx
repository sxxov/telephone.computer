import { Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { badgeCount } from "../../../ui/components/Badge";
import { NativeHost } from "../../../ui/components/NativeHost";
import type { Tab } from "../../../ui/components/TabCarousel";
import { useTheme } from "../../../ui/theme/useTheme";

/**
 * The most views a segmented control holds before its segments get too
 * narrow to read on a phone (All and three Spaces); more views switch through
 * the system's menu picker instead.
 */
const MOST_SEGMENTS = 4;

export type SpaceSwitcherIosProps = {
  tabs: readonly Tab[];
  selected: string;
  onSelect: (key: string) => void;
};

/** A view's name with its unread count: "Family · 7". */
function segmentLabel(tab: r<Tab>): string {
  const count = tab.count ?? 0;
  return count > 0 ? `${tab.label} · ${badgeCount(count)}` : tab.label;
}

/**
 * iOS: which chats the list shows, All or one Space, in the system's own
 * control (DR-15, `8799673a`, `7c5bb2b6`): the segmented picker, with its
 * sliding thumb, for up to four views, and the menu picker beyond that, so a
 * long list of Spaces never squeezes the segments. Each view's unread count
 * follows its name. With no Space there is nothing to switch, so nothing is
 * drawn; New Space is a bar button (`ChatsLayout`).
 */
export function SpaceSwitcherIos(props: r<SpaceSwitcherIosProps>) {
  const theme = useTheme();
  if (props.tabs.length < 2) return null;
  const segmented = props.tabs.length <= MOST_SEGMENTS;
  return (
    <View
      style={{
        paddingHorizontal: theme.space.lg,
        paddingBottom: theme.space.sm,
        alignItems: segmented ? "stretch" : "flex-start",
      }}
    >
      <NativeHost matchContents={segmented ? { vertical: true } : true}>
        <Picker
          label="Chat views"
          selection={props.selected}
          onSelectionChange={(key: string) => props.onSelect(key)}
          modifiers={[pickerStyle(segmented ? "segmented" : "menu")]}
        >
          {props.tabs.map((tab: r<Tab>) => (
            <SwiftText key={tab.key} modifiers={[tag(tab.key)]}>
              {segmentLabel(tab)}
            </SwiftText>
          ))}
        </Picker>
      </NativeHost>
    </View>
  );
}
