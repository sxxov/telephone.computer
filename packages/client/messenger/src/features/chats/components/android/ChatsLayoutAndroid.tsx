import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { Avatar } from "../../../../ui/components/Avatar";
import { pressFeedback } from "../../../../ui/components/press";
import { Text } from "../../../../ui/components/Text";
import { useTabSwipe } from "../../../../ui/components/tabSwipe";
import { useBarButton } from "../../../../ui/shell/BarButton";
import { CORNER } from "../../../../ui/theme/expressive";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatsLayoutProps } from "../ChatsLayout";
import { SearchBarButton } from "./SearchBarButton";
import { SpaceTabs } from "./SpaceTabs";

/** The title: the large top app bar's headline. */
const TITLE = "Chats";

/** The avatar in the bar: 32 dp, M3's top app bar avatar, in a 48 dp touch target. */
const AVATAR = 32;

/** How long after the search bar is declared the toolbar has its search view to open. */
const SEARCH_VIEW_DELAY = 250;

/** The large title's room: M3's large top app bar puts the headline 8 dp under the toolbar and 12 dp above what follows. */
const TITLE_ROOM = { top: 4, bottom: 12 } as const;

/** The person's avatar as the bar's leading item, which opens Settings. */
function AvatarButton(
  props: r<{
    account: NonNullable<ChatsLayoutProps["account"]>;
    onPress: () => void;
  }>,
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
        size={AVATAR}
      />
    </Pressable>
  );
}

/**
 * The top app bar's items: the avatar (a person symbol while signed out) at
 * the leading side, Compose at the trailing side. The bar is the page's tone
 * and flat; while the search is open it shows the small title.
 */
function Bar(
  props: r<
    Pick<ChatsLayoutProps, "account" | "searching"> & {
      onSettings: () => void;
      onCompose: () => void;
    }
  >,
) {
  const { tokens } = useTheme();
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
      <Stack.Screen
        options={{
          headerTitle: props.searching ? TITLE : "",
          headerShadowVisible: false,
          headerStyle: { backgroundColor: tokens.backgroundGrouped },
        }}
      />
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
 * The system search bar is declared only once the person asks for it (the M3
 * search bar on the page, Compose, or a link that opens search), so the top
 * app bar draws no second search button beside the page's search bar. It
 * takes focus as soon as it is there, and goes again when it closes.
 */
function useSearchRequest(
  props: r<
    Pick<ChatsLayoutProps, "searching" | "onCompose"> & {
      searchOnOpen: boolean;
    }
  >,
) {
  const [asked, setAsked] = useState(props.searchOnOpen);
  const [wasSearching, setWasSearching] = useState(props.searching);
  if (wasSearching !== props.searching) {
    setWasSearching(props.searching);
    if (!props.searching) setAsked(false);
  }
  const { onCompose, searching } = props;
  // The toolbar builds its search view a moment after the bar is declared; it opens once that is there.
  useEffect(() => {
    if (!asked || searching) return undefined;
    const open = setTimeout(onCompose, SEARCH_VIEW_DELAY);
    return () => clearTimeout(open);
  }, [asked, searching, onCompose]);
  return { declared: asked || searching, ask: () => setAsked(true) };
}

/**
 * The Chats screen on Android, from Google Messages' Material 3 Expressive
 * home (DR-16, `10819e2d`): two tones. The page, its top app bar, the large
 * title, the M3 search bar and the Space tabs are one surface in
 * surfaceContainer; the chats sit in one container of the lighter tone with
 * the extra large top corners, which runs to the bottom of the screen and
 * scrolls its rows inside. Swiping the list sideways switches Spaces. While
 * the search is open the page is its results.
 */
export function ChatsLayoutAndroid(
  props: r<ChatsLayoutProps & { searchOnOpen: boolean }>,
) {
  const theme = useTheme();
  const { tokens } = theme;
  const swipe = useTabSwipe(props.tabs, props.selected, props.onSelect);
  const search = useSearchRequest(props);
  return (
    <View style={{ flex: 1, backgroundColor: tokens.backgroundGrouped }}>
      <Bar
        account={props.account}
        searching={props.searching}
        onSettings={props.onSettings}
        onCompose={search.ask}
      />
      {search.declared && props.searchBar}
      {props.searching ? (
        props.results
      ) : (
        <>
          <View
            style={{
              paddingHorizontal: theme.space.lg,
              paddingTop: TITLE_ROOM.top,
              paddingBottom: TITLE_ROOM.bottom,
            }}
          >
            <Text role="largeTitle" header numberOfLines={1}>
              {TITLE}
            </Text>
          </View>
          <SearchBarButton
            placeholder="Search messages and memories"
            onPress={search.ask}
          />
          <SpaceTabs
            tabs={props.tabs}
            selected={props.selected}
            onSelect={props.onSelect}
            onNewSpace={props.onNewGroup}
            surface={tokens.backgroundGrouped}
          />
          <View
            {...swipe.handlers}
            style={{
              flex: 1,
              marginTop: theme.space.xs,
              backgroundColor: tokens.cardGrouped,
              borderTopLeftRadius: CORNER.extraLarge,
              borderTopRightRadius: CORNER.extraLarge,
              overflow: "hidden",
            }}
          >
            <Animated.View style={[{ flex: 1 }, swipe.style]}>
              {props.list(<View>{props.notices}</View>, null)}
            </Animated.View>
          </View>
        </>
      )}
    </View>
  );
}
