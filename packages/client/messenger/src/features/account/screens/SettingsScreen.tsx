import { useRouter } from "expo-router";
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
import { SettingsFrame } from "../components/settings/SettingsFrame";
import { SpacesSection } from "../components/settings/SpacesSection";

/**
 * Settings (ui.md 3.10): the account, the apps linked on this phone, the
 * devices, notifications, Spaces, storage and privacy, as grouped lists under
 * a large title on iOS and a top app bar on Android.
 */
export function SettingsScreen() {
  const router = useRouter();
  const linked = useLinkedAccounts();
  return (
    <SettingsFrame
      onBack={() =>
        router.canGoBack() ? router.back() : router.replace("/chats")
      }
    >
      <ProfileSection />
      <ChatAppsSection linked={linked} />
      <DevicesSection />
      <NotificationsSection linked={linked} />
      <SpacesSection />
      <StorageSection linked={linked} />
      <PrivacySection />
    </SettingsFrame>
  );
}
