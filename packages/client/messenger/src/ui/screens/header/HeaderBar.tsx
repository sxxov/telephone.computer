import {
  Stack as Router,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import type { ColorValue } from "react-native";
import { useBarActions } from "../../controls/BarActions";
import { SearchField } from "../../fields/SearchField";
import { LARGE_TITLE_BACK } from "../../shell/BarButton";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import type { HeaderState } from "./state";
import type { ScreenHeaderProps } from "./types";

/** iOS 26 and later draw a scroll edge effect under the bar, only where content scrolls beneath it. */
const SCROLL_EDGE = { top: "automatic" } as const;

/** A header without bar buttons. */
const NO_ACTIONS = {} as const;

/** A page's own back: the stack's back button and swipe give way to it (the page draws it as a bar action). */
const OWN_BACK = { headerBackVisible: false, gestureEnabled: false } as const;

/** What the header asks of the bar: its title, whether it is large, and the page it sits on. */
type BarLook = {
  title: string;
  display: ScreenHeaderProps["display"];
  /** Android: the large title has scrolled under the bar, which now shows it. */
  collapsed: boolean;
  /** Search is active: on Android the toolbar gives way, so the field's back arrow is the only way out (as WhatsApp's). */
  searching: boolean;
  /** The page's colour behind the bar and the content. */
  page: ColorValue;
  /** iOS: the content starts below the bar instead of scrolling under a transparent one. */
  contentBelow: boolean;
};

/**
 * The route options of a page's bar, one recipe per platform (RFC §5.4).
 * iOS: the native-stack bar, transparent over the content with the system's
 * scroll edge effect; a large title is the system's, which collapses into
 * the inline title by itself, and its back is the chevron alone (§0 R-8).
 * Android: the native stack's Material toolbar (back, predictive back and
 * actions) on the page's colour, flat; a large title is drawn in content in
 * `screenTitle`, so the toolbar shows no title until that one has scrolled
 * under it. While search is active the toolbar is hidden: the field moves to
 * the top and its back arrow leaves search, as WhatsApp's does.
 */
function barOptions(theme: r<Theme>, look: r<BarLook>): BarOptions {
  const large = look.display !== "inline";
  // The page colour is a theme role; the navigator only reads it.
  const page = look.page as string;
  if (theme.platform === "ios")
    return {
      title: look.title,
      headerShown: true,
      ...(look.contentBelow
        ? { headerTransparent: false }
        : { headerTransparent: true, scrollEdgeEffects: SCROLL_EDGE }),
      headerLargeTitleEnabled: large,
      headerLargeTitleShadowVisible: false,
      contentStyle: { backgroundColor: page },
      ...(large ? LARGE_TITLE_BACK.ios : {}),
    };
  return {
    title: look.title,
    headerShown: !look.searching,
    headerTitle: large && !look.collapsed ? "" : look.title,
    headerStyle: { backgroundColor: page },
    headerShadowVisible: false,
    contentStyle: { backgroundColor: page },
  };
}

/**
 * The bar part of the header stack: the route's bar options, the bar's
 * buttons (`actions`) and, on iOS, the bar's own search stacked under the
 * large title (`SearchField` `placement="header"` draws nothing in place
 * there). It renders anywhere in the screen's tree.
 */
export function HeaderBar(
  props: r<{
    header: ScreenHeaderProps;
    state: HeaderState;
    page: ColorValue;
    /** A page with stages of its own: its own back replaces the stack's back and swipe. */
    ownBack?: boolean;
  }>,
) {
  const theme = useTheme();
  const { header, state } = props;
  const actions = useBarActions(header.actions ?? NO_ACTIONS);
  // A toolbar's buttons show the bar (the router sets `headerShown`), so they are left out while it gives way.
  const hidden = theme.platform === "android" && state.searching;
  return (
    <>
      {header.actions === undefined || hidden ? null : actions}
      <Router.Screen
        options={{
          ...barOptions(theme, {
            title: header.title,
            display: header.display,
            collapsed: state.collapsed,
            searching: state.searching,
            page: props.page,
            contentBelow: header.contentBelow === true,
          }),
          ...(props.ownBack === true ? OWN_BACK : {}),
        }}
      />
      {theme.platform === "ios" && state.search !== undefined ? (
        <SearchField {...state.search} placement="header" />
      ) : null}
    </>
  );
}
