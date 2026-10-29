import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import { useMemo, type ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ANDROID_RADII } from "../theme/radius";
import type { Theme } from "../theme/theme";
import { barTitleFonts } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { LARGE_TITLE_BACK } from "../controls/native/barButtons";
import { firstRouteShown } from "../splash";

/**
 * The options every screen of the stack shares (C132):
 * - the page colour behind the screen;
 * - a status bar whose icons follow the appearance (dark icons on the light
 *   page, light ones on the dark page): set on Android, whose `auto` is always
 *   light; iOS's follows the appearance by itself, and the app's status bar is
 *   not per screen there (Info.plist), so a screen's style would only raise
 *   an error in a debug build;
 * - the system's own back button, with the menu a long press on it opens, and a back swipe from the far left edge only (C151);
 * - the bar's items: on iOS no tint is set, so bar buttons and the back chevron
 *   are the system's own monochrome glass (C135); on Android the Material top
 *   app bar draws its icons in the foreground colour, flat, with no shadow
 *   line. A title is always the label colour, never the accent, and grows
 *   with Dynamic Type as the system's own titles do (`barTitleFonts`).
 */
function shellOptions(theme: r<Theme>, fontScale: number): BarOptions {
  const ios = theme.platform === "ios";
  const fonts = barTitleFonts(theme.platform, fontScale);
  return {
    contentStyle: { backgroundColor: theme.color.surface.plain },
    // A screen behind the top one is frozen: it draws nothing while the page above is on screen, and once, with what
    // it missed, when it is shown again. Chats drew 5 to 6 times in the half second after a tap that opened a chat
    // (UL-70's profile), each time the conversation's queries refreshed what Chats also reads.
    freezeOnBlur: true,
    ...(ios
      ? {}
      : { statusBarStyle: theme.scheme === "dark" ? "light" : "dark" }),
    headerBackButtonMenuEnabled: true,
    // Back is the far left edge's swipe, as in WhatsApp and Messages, and nothing else: iOS 26's own default is a back swipe from
    // anywhere on the page, which beat a message's swipe to reply on a real phone (C151, the owner: "back action should only
    // happen on the far edge, not mid screen").
    ...(ios ? { fullScreenGestureEnabled: false } : {}),
    // One back for every pushed page: the chevron alone, so a title stays on the screen's centre whatever the previous
    // page's title is (a long label beside it pushed the title 73 pt off centre; the art director, UL-66).
    ...(ios ? { headerBackButtonDisplayMode: "minimal" } : {}),
    headerTitleStyle: { color: theme.color.text.primary, ...fonts?.title },
    headerLargeTitleStyle: {
      color: theme.color.text.primary,
      ...fonts?.largeTitle,
    },
    // iOS draws its own bar material and tint. The Android top app bar is the
    // page colour and flat, with no shadow line under it (M3, ui.md 1.10).
    ...(ios
      ? {}
      : {
          headerTintColor: theme.color.text.primary,
          headerStyle: { backgroundColor: theme.color.surface.plain },
          headerShadowVisible: false,
        }),
  };
}

/**
 * The navigator's theme in the system appearance. The native stack gives its
 * `dark` to every iOS navigation bar as the bar's interface style, so without
 * it each bar is forced light: in dark mode the glass of the bar buttons, the
 * back button and the search field was light, with dark text, and a large
 * title was black on the black page (DR-15).
 */
function navigationTheme(scheme: Theme["scheme"]) {
  return scheme === "dark" ? DarkTheme : DefaultTheme;
}

/**
 * The first page to focus lets the splash go (`firstRouteShown`): the page is up, not a bare window. The entry route
 * (`index`) is not a page: it only sends the person on (Chats, or the first run), so its focus is not the page the
 * splash waits for, or the splash would go before the first page is placed and the page would slide in over a bare window.
 */
const ENTRY_ROUTE = "index";
function firstRoute(props: r<{ route: r<{ name: string }> }>) {
  return {
    focus: () => {
      if (props.route.name !== ENTRY_ROUTE) firstRouteShown();
    },
  };
}

/**
 * The app's navigation: one expo-router stack, no tabs. Every screen shares
 * `shellOptions`; a screen converted to the native bar declares its own
 * header through `useBar` and `Stack.Toolbar`. The navigator's theme follows
 * the appearance, so the system bars do too.
 */
export function ShellStack(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <ThemeProvider value={navigationTheme(theme.scheme)}>
      <Stack
        screenOptions={shellOptions(theme, fontScale)}
        screenListeners={firstRoute}
      >
        {props.children}
      </Stack>
    </ThemeProvider>
  );
}

/**
 * iOS 26 draws a scroll edge effect under a bar, only where content scrolls beneath it. It is the soft one on every
 * page: the page's tone fading content out under the bar. `automatic` drew a frosted band with a 1 px rule at the
 * bar's foot over a scrolled kit page (the art director's checks on the Context menu page, AD4-3's class).
 */
const SCROLL_EDGE = { top: "soft" } as const;

/**
 * The route options of a screen whose list scrolls under the native bar (ui.md
 * 3.1, 3.2). On iOS 26 the bar is transparent, the list runs under it, and the
 * system fades and blurs what is beneath the bar's items: no gradient of ours.
 * The list sets `contentInsetAdjustmentBehavior="automatic"`, which starts its
 * content below the bar. `largeTitle` also asks for the large title that
 * collapses as the list scrolls. On Android the top app bar takes its own row
 * above the content, so there is nothing to ask for. `grouped` is Google's
 * Settings look on Android (DR-08), for a list of settings drawn by
 * `FormScreen grouped`: the page and the flat top app bar in the grouped
 * page colour, so the bar and the page are one surface; iOS asks nothing.
 * `sheet` is a form sheet route's look on Android (ui.md 1.10, DR-13):
 * surfaceContainerLow with M3's extra large top corners (the screen's own
 * background is the modal surface), opening at the one height that keeps its
 * top edge, and so its handle, under the status bar (AD0-116): the native
 * sheet lays its content out at its tallest detent and slides it down for a
 * shorter one, so a half-height detent hid whatever the content centred
 * (AD0-103). iOS keeps the system's sheet. On both it dims what is behind at
 * every detent (§0 R-9).
 * `form` is the route of a native form (`FormScreen`): `grouped` on Android,
 * and on iOS the transparent bar of `standard`, since the form insets its
 * rows under the bar itself and scrolls under it with the edge effect (ui.md
 * 6.3; DR-09: these bars were opaque with a hairline).
 */
export function useBar(): {
  standard: BarOptions;
  largeTitle: BarOptions;
  grouped: BarOptions;
  sheet: BarOptions;
  sheetFit: BarOptions;
  form: BarOptions;
} {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const page = theme.color.surface.screen.base;
  const sheet = theme.color.surface.modal.base;
  const { height } = useWindowDimensions();
  const top = useSafeAreaInsets().top;
  // The sheet's one height: the screen less the status bar (a fraction of the screen, as the native sheet takes it).
  const tallest = height > 0 ? 1 - top / height : 1;
  return useMemo(() => {
    const grouped: BarOptions = ios
      ? {}
      : {
          contentStyle: { backgroundColor: page },
          headerStyle: { backgroundColor: page },
        };
    const standard: BarOptions = ios
      ? { headerTransparent: true, scrollEdgeEffects: SCROLL_EDGE }
      : {};
    const sheetOptions: BarOptions = ios
      ? { sheetLargestUndimmedDetentIndex: "none" }
      : {
          contentStyle: { backgroundColor: sheet },
          sheetCornerRadius: ANDROID_RADII.sheet,
          sheetAllowedDetents: [tallest],
          sheetLargestUndimmedDetentIndex: "none",
        };
    return {
      standard,
      largeTitle: ios
        ? {
            headerTransparent: true,
            headerLargeTitleEnabled: true,
            headerLargeTitleShadowVisible: false,
            scrollEdgeEffects: SCROLL_EDGE,
            ...LARGE_TITLE_BACK.ios,
          }
        : LARGE_TITLE_BACK.android,
      grouped,
      form: ios ? standard : grouped,
      sheet: sheetOptions,
      // A sheet of a few rows that scroll nothing: as tall as its content on Android (the page's `SheetScreen` `fit`); iOS keeps its detents.
      sheetFit: ios
        ? sheetOptions
        : { ...sheetOptions, sheetAllowedDetents: "fitToContents" },
    };
  }, [ios, page, sheet, tallest]);
}
