import {
  Stack,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import { useMemo, type ReactNode } from "react";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

/**
 * The options every screen of the stack shares (C132):
 * - the page colour behind the screen;
 * - a status bar whose icons follow the appearance (dark icons on the light
 *   page, light ones on the dark page), the same on both platforms because
 *   Android's `auto` is always light;
 * - the system's own back button, with the menu a long press on it opens;
 * - the bar's items: on iOS no tint is set, so bar buttons and the back chevron
 *   are the system's own monochrome glass (the brand teal stays on controls in
 *   the page); on Android the Material top app bar draws its icons in the
 *   foreground colour. A title is always the label colour, never the tint.
 */
function shellOptions(theme: r<Theme>): BarOptions {
  const ios = theme.platform === "ios";
  return {
    contentStyle: { backgroundColor: theme.colors.pageList },
    statusBarStyle: theme.scheme === "dark" ? "light" : "dark",
    headerBackButtonMenuEnabled: true,
    headerTitleStyle: { color: theme.colors.label },
    headerLargeTitleStyle: { color: theme.colors.label },
    // iOS draws its own bar material and tint; the top app bar is the page colour.
    ...(ios
      ? {}
      : {
          headerTintColor: theme.tokens.foreground,
          headerStyle: { backgroundColor: theme.colors.pageList },
        }),
  };
}

/**
 * The app's navigation: one expo-router stack, no tabs. Every screen shares
 * `shellOptions`; a screen converted to the native bar declares its own
 * header through `useBar` and `Stack.Toolbar`, and a screen not yet converted
 * keeps drawing its own `ScreenHeader` with `headerShown: false` on its route.
 */
export function ShellStack(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return <Stack screenOptions={shellOptions(theme)}>{props.children}</Stack>;
}

/** iOS 26 draws a scroll edge effect under a bar, only where content scrolls beneath it. */
const SCROLL_EDGE = { top: "automatic" } as const;

/**
 * The route options of a screen whose list scrolls under the native bar (ui.md
 * 3.1, 3.2). On iOS 26 the bar is transparent, the list runs under it, and the
 * system fades and blurs what is beneath the bar's items: no gradient of ours.
 * The list sets `contentInsetAdjustmentBehavior="automatic"`, which starts its
 * content below the bar. `largeTitle` also asks for the large title that
 * collapses as the list scrolls. On Android the top app bar takes its own row
 * above the content, so there is nothing to ask for.
 */
export function useBar(): { standard: BarOptions; largeTitle: BarOptions } {
  const ios = useTheme().platform === "ios";
  return useMemo(
    () => ({
      standard: ios
        ? { headerTransparent: true, scrollEdgeEffects: SCROLL_EDGE }
        : {},
      largeTitle: ios
        ? {
            headerTransparent: true,
            headerLargeTitleEnabled: true,
            headerLargeTitleShadowVisible: false,
            scrollEdgeEffects: SCROLL_EDGE,
          }
        : {},
    }),
    [ios],
  );
}
