import { useAccountProfiles } from "../connections/account-profile-api";
import { useLinkedAccounts } from "../connections/api";
import { linkedWhatsAppPhone } from "./bypass";
import { liveStagingBypass } from "./config";

/**
 * The linked WhatsApp number a staging build sends to the plan bypass (C150), or null: always null in a build
 * without `EXPO_PUBLIC_STAGING_PLAN_BYPASS=1`, which does not even read the account's profile, and until the
 * profile is read.
 */
export function useStagingBypassPhone(): string | null {
  const enabled = liveStagingBypass();
  const linked = useLinkedAccounts();
  const accounts = enabled ? linked.accounts : [];
  const profiles = useAccountProfiles(accounts);
  return linkedWhatsAppPhone(accounts, profiles);
}
