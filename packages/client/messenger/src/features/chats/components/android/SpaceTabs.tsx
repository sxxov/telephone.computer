import { Icon as ComposeIcon, IconButton } from "@expo/ui/jetpack-compose";
import type { ColorValue } from "react-native";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import {
  TabRowView,
  type NativeTab,
} from "../../../../../modules/material-expressive";
import { badgeCount } from "../../../../ui/components/Badge";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { NativeHost } from "../../../../ui/components/NativeHost";
import type { Tab } from "../../../../ui/components/TabCarousel";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../../../../ui/symbols";
import { useTheme } from "../../../../ui/theme/useTheme";

/** A tab row is 48 dp tall; the host grows with large text. */
const ROW = 48;

/** What TalkBack says for a tab: its name, and its unread count when it has one. */
function tabDescription(tab: r<Tab>): string {
  const count = tab.count ?? 0;
  return count > 0 ? `${tab.label}, ${badgeCount(count)} unread` : tab.label;
}

/** The tabs as the native row takes them: the count drawn as a badge, "" for none. */
function nativeTabs(tabs: readonly r<Tab>[]): NativeTab[] {
  return tabs.map((tab: r<Tab>) => ({
    key: tab.key,
    label: tab.label,
    badge: (tab.count ?? 0) > 0 ? badgeCount(tab.count ?? 0) : "",
    description: tabDescription(tab),
  }));
}

export type SpaceTabsProps = {
  tabs: readonly Tab[];
  selected: string;
  onSelect: (key: string) => void;
  onNewSpace: () => void;
  /** The page colour the row sits on. */
  surface: ColorValue;
};

/**
 * The Space switcher on Android (ui.md 3.12, `55ee26bf`): Compose's own
 * `PrimaryScrollableTabRow` from the app's Material module, not a drawn copy.
 * Each tab has M3's large badge with its unread count, the selected one the
 * primary indicator under its content, and after the last tab the New Space
 * button, a plus as on iOS (`45d37e85`), scrolling with the tabs. The first
 * label lines up with the screen margin.
 */
export function SpaceTabs(props: r<SpaceTabsProps>) {
  const { tokens } = useTheme();
  const add = useNativeSymbol("add", BAR_SYMBOL_SIZE, "foreground");
  return (
    <NativeHost minHeight={ROW} layout={{ width: "100%" }}>
      <TabRowView
        tabs={nativeTabs(props.tabs)}
        selectedKey={props.selected}
        containerColor={props.surface}
        selectedColor={tokens.foreground}
        unselectedColor={tokens.mutedForeground}
        dividerColor="transparent"
        badgeColor={tokens.primary}
        badgeContentColor={tokens.primaryForeground}
        edgePadding={0}
        onTabChosen={(event) => props.onSelect(event.nativeEvent.key)}
      >
        {add.android !== null && (
          <IconButton
            onClick={props.onNewSpace}
            modifiers={[semantics({ contentDescription: "New Space" })]}
          >
            <ComposeIcon
              source={add.android}
              size={BAR_SYMBOL_SIZE}
              tint={androidColor(tokens.foreground)}
            />
          </IconButton>
        )}
      </TabRowView>
    </NativeHost>
  );
}
