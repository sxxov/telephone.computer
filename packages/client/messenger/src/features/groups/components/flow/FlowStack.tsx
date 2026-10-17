import { Stack, type NativeStackNavigationOptions } from "expo-router";
import { ShellStack, useBar } from "../../../../ui/shell/ShellStack";
import { useTheme } from "../../../../ui/theme/useTheme";
import { FLOW_SCREENS } from "../../steps";

type FlowScreen = (typeof FLOW_SCREENS)[number];

/**
 * A native form is its own scroll view, which the large title cannot collapse
 * with, so its bar stays opaque above it: the large title on iOS, the app
 * bar's title on Android.
 */
function formOptions(
  screen: r<FlowScreen>,
  ios: boolean,
): NativeStackNavigationOptions {
  return ios
    ? {
        title: screen.title,
        headerLargeTitleEnabled: true,
        headerLargeTitleShadowVisible: false,
      }
    : { title: screen.title };
}

/**
 * The new Space flow's own stack (`app/groups/new`): each step's native bar
 * with its large title, declared here once. A screen sets only what depends
 * on its data (its bar buttons). The outer route presents the stack as a sheet
 * on iOS and a full-screen modal on Android (`flowPresentation`).
 */
export function FlowStack() {
  const bar = useBar();
  const ios = useTheme().platform === "ios";
  return (
    <ShellStack>
      {FLOW_SCREENS.map((screen: r<FlowScreen>) => (
        <Stack.Screen
          key={screen.name}
          name={screen.name}
          options={
            screen.form
              ? formOptions(screen, ios)
              : { title: screen.title, ...bar.largeTitle }
          }
        />
      ))}
    </ShellStack>
  );
}
