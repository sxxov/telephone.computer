import { Stack } from "expo-router";
import type { ReactElement, ReactNode } from "react";
import { Animated, Pressable, View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { pressFeedback } from "../../../ui/components/press";
import { TabCarousel, type Tab } from "../../../ui/components/TabCarousel";
import { useTabSwipe } from "../../../ui/components/tabSwipe";
import { useBarButton } from "../../../ui/shell/BarButton";
import { useTheme } from "../../../ui/theme/useTheme";

/** The signed-in person, for the avatar that opens Settings. */
export type ChatsAccount = { name: string; seed: string };

export type ChatsLayoutProps = {
  /** Null while signed out: the bar shows a person icon. */
  account: ChatsAccount | null;
  tabs: readonly Tab[];
  selected: string;
  onSelect: (key: string) => void;
  onNewGroup: () => void;
  onSettings: () => void;
  onCompose: () => void;
  /** The native search bar's declaration: it draws in the navigation bar, and the page holds nothing of it. */
  searchBar: ReactNode;
  /** The search bar is open: `results` replace the Space tabs, the notices and the list. */
  searching: boolean;
  results: ReactNode;
  /** Status lines under the Space tabs. */
  notices: ReactNode;
  /** The list; it puts the header above its first row. */
  list: (header: r<ReactElement>) => ReactNode;
};

/** The avatar in the bar: 34 pt inside the glass circle iOS draws around a bar item, 36 dp on Android. */
const IOS_AVATAR = 34;
const ANDROID_AVATAR = 36;

/** The person's avatar as a bar item that opens Settings, in a touch target of the platform's size. */
function AvatarButton(
  props: r<{ account: ChatsAccount; onPress: () => void }>,
) {
  const theme = useTheme();
  const target = theme.size.hit;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Settings"
      onPress={props.onPress}
      {...pressFeedback(
        theme,
        {
          width: target,
          height: target,
          borderRadius: target / 2,
          alignItems: "center",
          justifyContent: "center",
        },
        { borderless: true },
      )}
    >
      <Avatar
        name={props.account.name}
        seed={props.account.seed}
        size={theme.platform === "ios" ? IOS_AVATAR : ANDROID_AVATAR}
      />
    </Pressable>
  );
}

/**
 * The Chats screen's native bar items (ui.md 3.1): the person's avatar at the
 * leading side, which opens Settings (a person symbol while signed out), and
 * Compose at the trailing side. The bar and its large title are the system's;
 * this draws nothing in the page.
 */
function ChatsBar(
  props: r<Pick<ChatsLayoutProps, "account" | "onSettings" | "onCompose">>,
) {
  const settings = useBarButton({
    label: "Settings",
    icon: "person",
    onPress: props.onSettings,
  });
  const compose = useBarButton({
    label: "Compose",
    icon: "compose",
    onPress: props.onCompose,
  });
  return (
    <>
      <Stack.Toolbar placement="left">
        {props.account === null ? (
          settings
        ) : (
          <Stack.Toolbar.View>
            <AvatarButton account={props.account} onPress={props.onSettings} />
          </Stack.Toolbar.View>
        )}
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">{compose}</Stack.Toolbar>
    </>
  );
}

/**
 * Android: while the search is open its results take Google's Settings look
 * (`SearchResults`), so the top app bar takes the same grouped page colour and
 * the bar and the results are one surface; otherwise the bar is the chat
 * list's own colour. iOS's bar is the system's glass either way.
 */
function SearchingBar(props: r<{ searching: boolean }>) {
  const { tokens } = useTheme();
  return (
    <Stack.Screen
      options={{
        headerStyle: {
          backgroundColor: props.searching
            ? tokens.backgroundGrouped
            : tokens.backgroundList,
        },
      }}
    />
  );
}

/**
 * The Chats screen's page, under the system bar and its large title. The
 * search bar is the system's, declared here and drawn in the bar; while it is
 * open the page is its results. Otherwise, on iOS the Space tabs and the
 * notices are the list's header, so they sit under the title and scroll away
 * with it; the list is the screen's first scroll view, which the large title
 * collapses with. On Android the tab row stays above the list, under the top
 * app bar. Swiping the page sideways switches to the next or previous Space,
 * the list following the finger.
 */
export function ChatsLayout(props: r<ChatsLayoutProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const swipe = useTabSwipe(props.tabs, props.selected, props.onSelect);
  const tabs = (
    <TabCarousel
      label="Chat views"
      tabs={props.tabs}
      selected={props.selected}
      onSelect={props.onSelect}
      trailing={{ label: "New Space", onPress: props.onNewGroup }}
    />
  );
  return (
    <View
      {...(props.searching ? {} : swipe.handlers)}
      style={{ flex: 1, backgroundColor: theme.tokens.backgroundList }}
    >
      <ChatsBar
        account={props.account}
        onSettings={props.onSettings}
        onCompose={props.onCompose}
      />
      {!ios && <SearchingBar searching={props.searching} />}
      {props.searchBar}
      {props.searching ? (
        props.results
      ) : (
        <>
          {/* Android: the tabs stay above the list, 4 dp under the top app bar, so a raised count clears the bar. */}
          {!ios && <View style={{ paddingTop: theme.space.xs }}>{tabs}</View>}
          <Animated.View style={[{ flex: 1 }, swipe.style]}>
            {props.list(
              ios ? (
                <View>
                  {tabs}
                  {props.notices}
                </View>
              ) : (
                <View>{props.notices}</View>
              ),
            )}
          </Animated.View>
        </>
      )}
    </View>
  );
}
