import {
  Stack as Router,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, type ColorValue } from "react-native";
import {
  ScrollEdgeView,
  scrollEdgeAvailable,
} from "../../../../modules/scroll-edge";
import { useBarActions } from "../../controls/BarActions";
import { SearchField } from "../../fields/SearchField";
import { LARGE_TITLE_BACK } from "../../controls/native/barButtons";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import { useScrolledBarTone } from "../barTone";
import { BarVeil } from "./BarVeil";
import type { HeaderState } from "./state";
import type { RestState, ScreenHeaderProps } from "./types";

/**
 * iOS 26 and later draw a scroll edge effect under the bar, only where content scrolls beneath it. It is the soft
 * one on every large-title page: the page's tone fading content out under the bar. `automatic` drew a lighter band
 * with a hard edge over a grey page (AD4-3).
 */
const SCROLL_EDGE = { top: "soft" } as const;

/**
 * The mark that tells the iOS scroll edge module where the page's top is: a hairline at the top of the screen, which
 * makes the edge under the bar soft on any page's scroll view and keeps a page at rest at its top when the bar grows to
 * its large title (AD1-17). It takes no touches.
 */
const TOP_MARK = {
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  height: StyleSheet.hairlineWidth,
} as const;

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
  /** Android: content has scrolled under the bar, which takes this tone in the page's place (AD5-4). */
  scrolled: { under: boolean; tone: ColorValue };
  /** Search is active: on Android the toolbar gives way, so the field's back arrow is the only way out (as WhatsApp's). */
  searching: boolean;
  /** The page's colour behind the bar and the content. */
  page: ColorValue;
  /** iOS: nothing scrolls under the bar (a picker's pinned top), so the bar is opaque and the page starts under it. */
  opaque: boolean;
  /** iOS: the page opened with its large title scrolled away, and still rests there: the bar is inline. */
  held: boolean;
};

/**
 * The route options of a page's bar, one recipe per platform (RFC §5.4).
 * iOS: the native-stack bar, transparent over the content with the system's
 * scroll edge effect; a large title is the system's, which collapses into
 * the inline title by itself, and its back is the chevron alone (§0 R-8).
 * Android: the native stack's Material toolbar (back, predictive back and
 * actions) on the page's colour, flat; a large title is drawn in content in
 * `screenTitle`, so the toolbar shows no title until that one has scrolled
 * under it, and, as M3's large top app bar does, it steps one container up
 * from the page (`surfaceContainerHigh`) while content is under it, so the
 * edge where rows are cut is the bar's own, never an invisible one (AD5-4).
 * While search is active the toolbar is hidden: the field moves to
 * the top and its back arrow leaves search, as WhatsApp's does.
 */
function barOptions(theme: r<Theme>, look: r<BarLook>): BarOptions {
  const large = look.display !== "inline" && !look.held;
  // The page colour is a theme role; the navigator only reads it.
  const page = look.page as string;
  if (theme.platform === "ios")
    return {
      title: look.title,
      headerShown: true,
      headerTransparent: !look.opaque,
      headerLargeTitleEnabled: large,
      headerLargeTitleShadowVisible: false,
      ...(look.opaque ? {} : { scrollEdgeEffects: SCROLL_EDGE }),
      contentStyle: { backgroundColor: page },
      ...(large ? LARGE_TITLE_BACK.ios : {}),
    };
  return {
    title: look.title,
    headerShown: !look.searching,
    headerTitle: large && !look.collapsed ? "" : look.title,
    headerStyle: {
      backgroundColor: look.scrolled.under
        ? (look.scrolled.tone as string)
        : page,
    },
    headerShadowVisible: false,
    contentStyle: { backgroundColor: page },
  };
}

/**
 * Whether the bar gets a veil (`BarVeil`): iOS, a bar that content scrolls under, and a search, a large title or a
 * page that opened with its large title scrolled away.
 */
function veiled(
  theme: r<Theme>,
  header: r<ScreenHeaderProps>,
  search: boolean,
  rest: RestState | undefined,
): boolean {
  return (
    theme.platform === "ios" &&
    header.opaque !== true &&
    (search || header.display !== "inline" || rest !== undefined)
  );
}

/** What the veil is told of the scroll: the page's offset, while a list that reports it is on screen and search is not active. */
function offsetOf(follows: boolean, state: r<HeaderState>) {
  return follows && !state.searching ? { offset: state.offset } : {};
}

/**
 * The bar part of the header stack: the route's bar options, the bar's
 * buttons (`actions`) and, on iOS, the bar's own search stacked under the
 * large title (`SearchField` `placement="header"` draws nothing in place
 * there, but its native observer is a view). It wraps the page's content and
 * draws its views after it, never before: the system finds the page's scroll
 * view by following the screen's first child down, and an observer that came
 * first ended that search, so the large title never collapsed, no edge effect
 * was drawn under the bar and the form's top inset was wrong (AD4-1, AD4-6).
 */
export function HeaderBar(
  props: r<{
    header: ScreenHeaderProps;
    state: HeaderState;
    page: ColorValue;
    /** A page with stages of its own: its own back replaces the stack's back and swipe. */
    ownBack?: boolean;
    /** iOS: the page opened with its large title scrolled away (`RestState`). */
    rest?: RestState;
    /** The page's list reports its scroll to `state.onScroll`: the bar's veil follows that offset (`BarVeil`). */
    followsScroll?: boolean;
    /** The page's content: the bar's views come after it. */
    children?: ReactNode;
  }>,
) {
  const theme = useTheme();
  const { header, state } = props;
  const tone = useScrolledBarTone();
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
            scrolled: { under: state.under, tone },
            searching: state.searching,
            page: props.page,
            opaque: header.opaque === true,
            held: props.rest === "held",
          }),
          ...(props.ownBack === true ? OWN_BACK : {}),
        }}
      />
      {props.children}
      {theme.platform === "ios" &&
      header.display !== "inline" &&
      header.opaque !== true &&
      scrollEdgeAvailable() ? (
        <ScrollEdgeView edge="top" pointerEvents="none" style={TOP_MARK} />
      ) : null}
      {veiled(theme, header, state.search !== undefined, props.rest) ? (
        <BarVeil
          page={props.page}
          large={header.display !== "inline" && props.rest !== "held"}
          opened={props.rest !== undefined}
          search={state.search !== undefined}
          {...offsetOf(props.followsScroll === true, state)}
        />
      ) : null}
      {theme.platform === "ios" && state.search !== undefined ? (
        <SearchField {...state.search} placement="header" />
      ) : null}
    </>
  );
}
