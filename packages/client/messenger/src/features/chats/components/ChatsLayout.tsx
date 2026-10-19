import { Stack } from "expo-router";
import type { ReactElement, ReactNode } from "react";
import { Animated, Pressable, View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { pressFeedback } from "../../../ui/components/press";
import { TabCarousel, type Tab } from "../../../ui/components/TabCarousel";
import { useTabSwipe } from "../../../ui/components/tabSwipe";
import { useBarButton } from "../../../ui/shell/BarButton";
import {
  LargeTitleHeader,
  largeTitleBar,
  useLargeTitle,
  type LargeTitleList,
} from "../../../ui/shell/LargeTitle";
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
  /** The list; it puts the header above its first row, and on Android starts below the large title (null on iOS). */
  list: (header: r<ReactElement>, title: r<LargeTitleList> | null) => ReactNode;
};

/** The title, the system's large title on iOS (the route's) and the kit's on Android. */
const TITLE = "Chats";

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
 * Android's top app bar: while the search is open its results take Google's
 * Settings look (`SearchResults`), so the bar takes the same grouped page
 * colour and the bar and the results are one surface; otherwise it is M3's
 * large top app bar (ui.md 3.12), the small title only once the large one has
 * collapsed, in surface, and in surfaceContainer once the chats run under it.
 * iOS's bar is the system's glass with its own large title.
 */
function AndroidBar(props: r<{ searching: boolean; collapsed: boolean }>) {
  const theme = useTheme();
  return (
    <Stack.Screen
      options={
        props.searching
          ? {
              headerTitle: TITLE,
              headerStyle: { backgroundColor: theme.tokens.backgroundGrouped },
            }
          : largeTitleBar(theme, TITLE, props.collapsed)
      }
    />
  );
}

/**
 * The Chats screen's page, under the system bar and its large title. The
 * search bar is the system's, declared here and drawn in the bar; while it is
 * open the page is its results. Otherwise, on iOS the Space tabs and the
 * notices are the list's header, so they sit under the title and scroll away
 * with it; the list is the screen's first scroll view, which the large title
 * collapses with. On Android the large title and the tab row sit over the top
 * of the list, under the top app bar: the title collapses into the bar as the
 * list scrolls and the tabs stay. Swiping the page sideways switches to the
 * next or previous Space, the list following the finger.
 */
export function ChatsLayout(props: r<ChatsLayoutProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const swipe = useTabSwipe(props.tabs, props.selected, props.onSelect);
  // Android: the list is drawn anew at its top when the search opens or closes, so the title opens again.
  const large = useLargeTitle(ios ? null : props.searching);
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
      // Android: the large title moves up under the top app bar, out of the page.
      style={{
        flex: 1,
        backgroundColor: theme.tokens.backgroundList,
        ...(ios ? {} : { overflow: "hidden" as const }),
      }}
    >
      <ChatsBar
        account={props.account}
        onSettings={props.onSettings}
        onCompose={props.onCompose}
      />
      {!ios && (
        <AndroidBar searching={props.searching} collapsed={large.collapsed} />
      )}
      {props.searchBar}
      {props.searching ? (
        props.results
      ) : (
        <>
          <Animated.View style={[{ flex: 1 }, swipe.style]}>
            {ios
              ? props.list(
                  <View>
                    {tabs}
                    {props.notices}
                  </View>,
                  null,
                )
              : props.list(<View>{props.notices}</View>, {
                  onScroll: large.onScroll,
                  inset: large.inset,
                })}
          </Animated.View>
          {/* Android: the large title over the top of the list, and under it the tabs, 4 dp below the title so a raised count clears it. */}
          {!ios && (
            <LargeTitleHeader title={TITLE} state={large}>
              <View style={{ paddingTop: theme.space.xs }}>{tabs}</View>
            </LargeTitleHeader>
          )}
        </>
      )}
    </View>
  );
}
