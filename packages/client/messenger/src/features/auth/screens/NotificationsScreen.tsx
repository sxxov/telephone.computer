import { useRouter } from "expo-router";
import { View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { useAskForNotifications } from "../api";
import { NotificationCards } from "../components/NotificationCards";
import { pathAfter } from "../first-run";

/**
 * FTUE09, "Get a Nudge": says what the notifications are for, then asks the
 * system for permission. Turning them on and "Not now" both go on to "First
 * Space"; the answer never stops the first run.
 */
export function NotificationsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const goOn = () => router.push(pathAfter("notifications"));
  const ask = useAskForNotifications(goOn);
  return (
    <FirstRunPage
      title="Get a Nudge"
      subtitle="We tell you when a message needs a reply, so nothing gets missed. Nothing else."
      {...(router.canGoBack() ? { onBack: () => router.back() } : {})}
      actions={{
        primary: {
          label: "Turn on notifications",
          disabled: ask.isPending,
          onPress: () => ask.mutate(),
        },
        secondary: { label: "Not now", onPress: goOn },
      }}
    >
      <NotificationCards />
      <View style={{ marginTop: theme.space.lg }}>
        <Text role="caption" color="labelSecondary">
          Sender names and message previews show on this phone only. You can
          turn them off in Settings.
        </Text>
      </View>
    </FirstRunPage>
  );
}
