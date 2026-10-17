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
import { SyncStatusSection } from "../components/settings/SyncStatusSection";

/**
 * Settings (ui.md 3.10) as a native list (C132): the account, the apps linked
 * on this phone, each Space's sync status (C134), the devices, notifications, Spaces, storage and privacy, as a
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
        <SyncStatusSection />
        <DevicesSection />
        <NotificationsSection linked={linked} />
        <SpacesSection />
        <StorageSection linked={linked} />
        <PrivacySection />
      </FormScreen>
    </ConfirmHost>
  );
}
