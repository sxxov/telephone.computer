import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { useTheme } from "../theme/useTheme";

/**
 * The app's navigation: one expo-router stack, no tabs. A screen is pushed on
 * the page colour of the platform and brings its own `ScreenHeader`; screens
 * not yet rebuilt keep their native headers through `Stack.Screen` options.
 */
export function ShellStack(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: theme.colors.pageList },
      }}
    >
      {props.children}
    </Stack>
  );
}
