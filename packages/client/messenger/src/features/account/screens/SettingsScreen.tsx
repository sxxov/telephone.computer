import { FormScreen } from "../../../ui";
import { useLinkedAccounts } from "../../connections/api";
import { AccountGroup } from "../components/settings/AccountGroup";
import {
  DevicesSection,
  PrivacySection,
} from "../components/settings/AccountSections";
import {
  ChatAppsSection,
  NotificationsSection,
  StorageSection,
} from "../components/settings/PhoneSections";
import { SpacesSection } from "../components/settings/SpacesSection";
import { useAccountTop } from "../settings-account";

/**
 * Settings (ui.md 3.10) as a native form below the route's own bar, whose
 * large title names it: the signed-in person's profile, then the account's
 * rows, the apps linked on this phone, the devices, notifications, Spaces,
 * storage and privacy (a Space's sync status is on its own screen, C137).
 * Each confirmation is the app's dialog.
 */
export function SettingsScreen() {
  const linked = useLinkedAccounts();
  const top = useAccountTop();
  return (
    <FormScreen {...(top.profile === null ? {} : { profile: top.profile })}>
      <AccountGroup view={top.view} />
      <ChatAppsSection linked={linked} />
      <DevicesSection />
      <NotificationsSection linked={linked} />
      <SpacesSection />
      <StorageSection linked={linked} />
      <PrivacySection />
    </FormScreen>
  );
}
