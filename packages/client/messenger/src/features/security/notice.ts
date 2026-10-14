import type { ReadDeviceSecurityResponse } from "@common/contracts/native/device";

/**
 * The warning shown while the phone has no passcode, or null. Chats stay on
 * the phone under the OS's protection only (C102), which a passcode keys.
 */
export function passcodeNotice(
  security: r<ReadDeviceSecurityResponse> | undefined,
): string | null {
  if (security === undefined || security.passcodeSet) return null;
  return "This phone has no passcode, so anyone holding it can read the chats stored on it. Set a passcode or screen lock in the phone's settings to protect them.";
}
