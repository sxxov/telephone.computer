import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { SearchCapsule } from "../../../ui/components/SearchCapsule";
import { TabCarousel, type Tab } from "../../../ui/components/TabCarousel";
import { ScreenHeader, useHeaderInset } from "../../../ui/shell/ScreenHeader";
import { useTheme } from "../../../ui/theme/useTheme";

/** The signed-in person, for the avatar that opens Settings. */
export type ChatsAccount = { name: string; seed: string };

export type ChatsLayoutProps = {
  /** Null while signed out: the avatar shows a person icon. */
  account: ChatsAccount | null;
  tabs: readonly Tab[];
  selected: string;
  onSelect: (key: string) => void;
  onNewGroup: () => void;
  onSettings: () => void;
  onCompose: () => void;
  onSearch: () => void;
  /** Status lines under the search capsule. */
  notices: ReactNode;
  /** The list; it puts the header above its first row. */
  list: (header: r<ReactElement>) => ReactNode;
};

/** The avatar in the top bar: 34 pt in a glass circle, 36 pt in the app bar's button. */
const IOS_AVATAR = 34;
const ANDROID_AVATAR = 36;

/**
 * The Chats screen's frame. On iOS the avatar and Compose float as glass over
 * the list, and the carousel and search capsule scroll with the rows. On
 * Android the app bar, tab row and search bar stay above the list, which
 * scrolls beneath them, and starts from its top again on each tab. Android's
 * app bar takes its own row, so it comes first; iOS draws its header last,
 * over the list.
 */
export function ChatsLayout(props: r<ChatsLayoutProps>) {
  const theme = useTheme();
  const inset = useHeaderInset();
  const ios = theme.platform === "ios";
  const header = (
    <ScreenHeader
      surface="pageList"
      leading={{
        label: "Settings",
        onPress: props.onSettings,
        ...(props.account === null
          ? { icon: "person" as const }
          : {
              node: (
                <Avatar
                  name={props.account.name}
                  seed={props.account.seed}
                  size={ios ? IOS_AVATAR : ANDROID_AVATAR}
                />
              ),
            }),
      }}
      trailing={[
        { label: "Compose", icon: "compose", onPress: props.onCompose },
      ]}
    />
  );
  const tabs = (
    <View>
      <TabCarousel
        label="Chat views"
        tabs={props.tabs}
        selected={props.selected}
        onSelect={props.onSelect}
        trailing={{ label: "New Space", onPress: props.onNewGroup }}
      />
    </View>
  );
  const search = (
    <SearchCapsule
      label="Search messages and memories"
      onPress={props.onSearch}
      layout={{
        marginHorizontal: theme.space.lg,
        marginTop: ios ? theme.space.md : theme.space.sm,
        marginBottom: ios ? theme.space.lg : theme.space.sm,
      }}
    />
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.pageList }}>
      {!ios && header}
      {!ios && tabs}
      {!ios && search}
      <View key={ios ? "list" : props.selected} style={{ flex: 1 }}>
        {props.list(
          ios ? (
            <View>
              <View style={{ height: inset }} />
              {tabs}
              {search}
              {props.notices}
            </View>
          ) : (
            <View>{props.notices}</View>
          ),
        )}
      </View>
      {ios && header}
    </View>
  );
}
