import {
  Stack as Router,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import type { ReactElement } from "react";
import { useWindowDimensions } from "react-native";
import { useBar } from "../shell/ShellStack";
import type { Theme } from "../theme/theme";
import { barTitleFonts } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { pageColor } from "./surfaces";

/**
 * A step of the flow: its route's name and its title, which is also the
 * bar's first frame; `bar: "none"` for a page with no bar at all (the
 * welcome, `BrandPage`), so not even its first frame shows one; `back:
 * false` for a page the steps behind it cannot be gone back to (the new
 * Space's gift: the Space is made), with no back button and no swipe.
 */
type FlowRoute = {
  name: string;
  title: string;
  bar?: "none";
  back?: false;
};

/** A route's own options: its title, and no bar or no way back when it says so. */
function routeOptions(route: r<FlowRoute>): BarOptions {
  return {
    title: route.title,
    ...(route.bar === "none" ? { headerShown: false } : {}),
    ...(route.back === false
      ? { headerBackVisible: false, gestureEnabled: false }
      : {}),
  };
}

type FlowStackProps = { routes: readonly FlowRoute[] };

export type { FlowRoute };

/**
 * What every step shares: the page colour behind it (so a push or a pop
 * never shows a white edge), the system back with its long-press menu, and
 * the bar's colours. iOS draws its own bar material and tint, and its status
 * bar follows the appearance by itself; Android's top app bar is the page
 * colour and flat, with no shadow line (ui.md 1.10), and holds no title
 * until a page's large title has scrolled under it (`FlowPage`). Titles
 * grow with Dynamic Type (`barTitleFonts`).
 */
function flowOptions(theme: r<Theme>, fontScale: number): BarOptions {
  const page = pageColor(theme, "page") as string;
  const fonts = barTitleFonts(theme.platform, fontScale);
  const title = theme.color.text.primary as string;
  const shared: BarOptions = {
    contentStyle: { backgroundColor: page },
    headerBackButtonMenuEnabled: true,
    headerTitleStyle: { color: title, ...fonts?.title },
    headerLargeTitleStyle: { color: title, ...fonts?.largeTitle },
  };
  // Back is the far left edge's swipe only, as in the app's other stacks (`shellOptions`, C151).
  if (theme.platform === "ios")
    return { ...shared, fullScreenGestureEnabled: false };
  return {
    ...shared,
    statusBarStyle: theme.scheme === "dark" ? "light" : "dark",
    headerTintColor: theme.color.text.primary as string,
    headerStyle: { backgroundColor: page },
    headerShadowVisible: false,
    headerTitle: "",
  };
}

/**
 * A flow's steps as screens of the app's own stack, for a flow that is not modal (the first run and linking a chat
 * app): each step is a route `<prefix>/<name>` of the one stack, with the flow's bar (the large title, the page
 * colour behind it, the chevron-only back) declared on the route. A flow laid out as a stack of its own, inside a
 * route of the app's, was laid out under the bar the screen it opened over was showing (Search's), then jumped when
 * that bar left (UL-66's finding); as screens of the app's stack its steps are pushed like any other page.
 * Returned as elements, as `Stack` reads only its direct children.
 */
export function useFlowScreens(
  props: r<{ prefix: string; routes: readonly FlowRoute[] }>,
): ReactElement[] {
  const theme = useTheme();
  const bar = useBar();
  const { fontScale } = useWindowDimensions();
  return props.routes.map((route: r<FlowRoute>) => (
    <Router.Screen
      key={route.name}
      name={`${props.prefix}/${route.name}`}
      options={{
        ...bar.largeTitle,
        ...flowOptions(theme, fontScale),
        ...routeOptions(route),
      }}
    />
  ));
}

/**
 * A flow's own stack (the new Space): each step's route with its title,
 * under the platform's bar with the large title and the chevron-only back
 * (§0 R-8). A page sets what depends on its state (`FlowPage`: a title that
 * changes, Skip, a back through its own stages; `BrandPage`: no bar).
 */
export function FlowStack(props: r<FlowStackProps>) {
  const theme = useTheme();
  const bar = useBar();
  const { fontScale } = useWindowDimensions();
  return (
    <Router
      screenOptions={{ ...bar.largeTitle, ...flowOptions(theme, fontScale) }}
    >
      {props.routes.map((route: r<FlowRoute>) => (
        <Router.Screen
          key={route.name}
          name={route.name}
          options={routeOptions(route)}
        />
      ))}
    </Router>
  );
}
