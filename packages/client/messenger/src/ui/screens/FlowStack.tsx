import {
  Stack as Router,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import { useBar } from "../shell/ShellStack";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { pageColor } from "./surfaces";

/**
 * A step of the flow: its route's name and its title, which is also the
 * bar's first frame; `bar: "none"` for a page with no bar at all (the
 * welcome, `BrandPage`), so not even its first frame shows one.
 */
type FlowRoute = { name: string; title: string; bar?: "none" };

type FlowStackProps = { routes: readonly FlowRoute[] };

/**
 * What every step shares: the page colour behind it (so a push or a pop
 * never shows a white edge), the system back with its long-press menu, and
 * the bar's colours. iOS draws its own bar material and tint, and its status
 * bar follows the appearance by itself; Android's top app bar is the page
 * colour and flat, with no shadow line (ui.md 1.10), and holds no title
 * until a page's large title has scrolled under it (`FlowPage`).
 */
function flowOptions(theme: r<Theme>): BarOptions {
  const page = pageColor(theme, "page") as string;
  const shared: BarOptions = {
    contentStyle: { backgroundColor: page },
    headerBackButtonMenuEnabled: true,
    headerTitleStyle: { color: theme.color.text.primary as string },
    headerLargeTitleStyle: { color: theme.color.text.primary as string },
  };
  if (theme.platform === "ios") return shared;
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
 * A flow's own stack (the first run): each step's route with its title,
 * under the platform's bar with the large title and the chevron-only back
 * (§0 R-8). A page sets what depends on its state (`FlowPage`: a title that
 * changes, Skip, a back through its own stages; `BrandPage`: no bar).
 */
export function FlowStack(props: r<FlowStackProps>) {
  const theme = useTheme();
  const bar = useBar();
  return (
    <Router screenOptions={{ ...bar.largeTitle, ...flowOptions(theme) }}>
      {props.routes.map((route: r<FlowRoute>) => (
        <Router.Screen
          key={route.name}
          name={route.name}
          options={
            route.bar === "none"
              ? { title: route.title, headerShown: false }
              : { title: route.title }
          }
        />
      ))}
    </Router>
  );
}
