import { useLinkedAccounts } from "../../connections/api";
import { ConfirmHost } from "../../groups/components/form/ConfirmHost";
import { FormScreen } from "../../groups/components/form/FormScreen";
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
 * on this phone, the devices, notifications, Spaces, storage and privacy, as a
 * SwiftUI `Form` on iOS and Material 3 list items on Android, below the
 * route's own bar, whose large title names it. Confirmations are one native
 * dialog beside the list.
 */
export function SettingsScreen() {
  const linked = useLinkedAccounts();
  return (
    <ConfirmHost>
      <FormScreen>
        <ProfileSection />
        <ChatAppsSection linked={linked} />
        {/* The Sync status group (BP-05) goes here, between Chat apps and Devices. */}
        <DevicesSection />
        <NotificationsSection linked={linked} />
        <SpacesSection />
        <StorageSection linked={linked} />
        <PrivacySection />
      </FormScreen>
    </ConfirmHost>
  );
}
