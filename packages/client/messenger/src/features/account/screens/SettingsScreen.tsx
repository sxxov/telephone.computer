import { useRouter } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../../../ui/components/Text";
import { ScreenHeader, useHeaderInset } from "../../../ui/shell/ScreenHeader";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLinkedAccounts } from "../../connections/api";
import {
  DevicesSection,
  PrivacySection,
  ProfileSection,
} from "../components/settings/AccountSections";
import {
  ChatAppsSection,
  NotificationsSection,
  StorageSection,
} from "../components/settings/PhoneSections";
import { SpacesSection } from "../components/settings/SpacesSection";

/**
 * Settings (ui.md 3.10): the account, the apps linked on this phone, the
 * devices, notifications, Spaces, storage and privacy, as grouped lists under
 * a large title on iOS and a top app bar on Android.
 */
export function SettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const top = useHeaderInset();
  const linked = useLinkedAccounts();
  const ios = theme.platform === "ios";
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.page }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: top,
          paddingHorizontal: theme.space.lg,
          paddingBottom: insets.bottom + theme.space.xxxl,
        }}
      >
        {ios && (
          <View
            style={{
              paddingHorizontal: theme.space.xs,
              paddingBottom: theme.space.xl,
            }}
          >
            <Text role="largeTitle" header>
              Settings
            </Text>
          </View>
        )}
        <ProfileSection />
        <ChatAppsSection linked={linked} />
        <DevicesSection />
        <NotificationsSection linked={linked} />
        <SpacesSection />
        <StorageSection linked={linked} />
        <PrivacySection />
      </ScrollView>
      <ScreenHeader
        {...(ios ? {} : { title: "Settings" })}
        leading={{
          label: "Back to chats",
          icon: "back",
          onPress: () =>
            router.canGoBack() ? router.back() : router.replace("/chats"),
        }}
      />
    </View>
  );
}
