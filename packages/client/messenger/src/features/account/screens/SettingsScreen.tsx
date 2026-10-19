import { useLinkedAccounts } from "../../connections/api";
import { ConfirmHost } from "../../../ui/form/ConfirmHost";
import { FormScreen } from "../../../ui/form/FormScreen";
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
 * Settings (ui.md 3.10) as a native list (C132): the account, the apps linked
 * on this phone, the devices, notifications, Spaces, storage and privacy (a Space's sync status is on its own
 * screen, C137), as a
 * SwiftUI `Form` on iOS and Material 3 list items on Android in Google's
 * Settings look (a grouped page under lighter segments, DR-08), below the
 * route's own bar, whose large title names it. Confirmations are one native
 * dialog beside the list.
 */
export function SettingsScreen() {
  const linked = useLinkedAccounts();
  return (
    <ConfirmHost>
      <FormScreen grouped>
        <ProfileSection />
        <ChatAppsSection linked={linked} />
        <DevicesSection />
        <NotificationsSection linked={linked} />
        <SpacesSection />
        <StorageSection linked={linked} />
        <PrivacySection />
      </FormScreen>
    </ConfirmHost>
  );
}
