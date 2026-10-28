import { FormScreen, ProfileHeader } from "../../../ui";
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
 * Settings (ui.md 3.10) as a native form under its large title, on both
 * platforms (AD0-110: a top-level page): the signed-in person's profile,
 * then the apps linked on this phone, the devices, notifications, Spaces,
 * storage and privacy (a Space's sync status is on its own screen, C137),
 * and Sign out last, the dangerous thing at the end as the platforms'
 * account pages have it (AD0-40). While nobody is signed in, the way to sign
 * in (or why not) leads instead. Each confirmation is the app's dialog.
 */
export function SettingsScreen() {
  const linked = useLinkedAccounts();
  const top = useAccountTop();
  const signedIn = top.view.kind === "signed_in";
  // Reading the account: the profile is the kit's pending one (blank words at the profile's real height under its
  // skeleton, which fades out over the profile that replaces it in place), and the rows under it never move.
  const checking = top.view.kind === "checking";
  const profile = top.profile ?? (checking ? ProfileHeader.pending({}) : null);
  return (
    <FormScreen
      header={{ title: "Settings" }}
      {...(profile === null ? {} : { profile })}
    >
      {signedIn || checking ? null : <AccountGroup view={top.view} />}
      <ChatAppsSection linked={linked} />
      <DevicesSection checking={checking} />
      <NotificationsSection linked={linked} />
      <SpacesSection checking={checking} />
      <StorageSection linked={linked} />
      <PrivacySection />
      {signedIn ? <AccountGroup view={top.view} /> : null}
    </FormScreen>
  );
}
