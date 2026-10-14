import { useQuery } from "@tanstack/react-query";
import { appPlatform } from "../../native/app";

const securityKeys = { device: ["security", "device"] as const };

/**
 * Whether this phone has a passcode, read again whenever a screen showing it
 * opens, so setting one in the phone's settings clears the warning.
 */
export function useDeviceSecurity() {
  return useQuery({
    queryKey: securityKeys.device,
    queryFn: () => appPlatform.readDeviceSecurity({}),
  });
}
