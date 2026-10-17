import * as Sentry from "@sentry/react-native";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "../../../../ui/theme/useTheme";
import { appPlatform } from "../../../../native/app";

const authorizationKey = ["notifications", "authorization"] as const;

/**
 * What the system lets the app do about notifications, read without asking
 * (iOS; Android keeps its own setting). It is read again whenever the app
 * returns to the foreground, which is where the person comes back from the
 * system's settings after changing it. A read that fails is reported and
 * answers null, which the row shows as no value.
 */
export function useSystemNotifications() {
  const ios = useTheme().platform === "ios";
  return useQuery({
    queryKey: authorizationKey,
    queryFn: async () => {
      try {
        return await appPlatform.readNotificationAuthorization({});
      } catch (error) {
        Sentry.captureException(error);
        return null;
      }
    },
    enabled: ios,
  });
}
