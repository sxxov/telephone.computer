import { Stack } from "expo-router";
import { useTheme } from "../../src/ui/theme/useTheme";

// The first run draws its own header on every page (FirstRunPage), so the
// stack's header is off; its background is the page colour, so a push or pop
// never shows a white edge.
export default function OnboardingLayout() {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.colors.page },
      }}
    />
  );
}
