import * as Sentry from "@sentry/react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationAuthorization } from "@common/contracts/native/device";
import { appPlatform } from "../../../../native/app";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { NotificationStatus } from "../../../auth/notification-permission";

const authorizationKey = ["notifications", "authorization"] as const;

/**
 * What the system lets the app do about notifications, read without asking
 * (iOS; Android keeps its own setting), and the way to ask. The status is read
 * again whenever the app returns to the foreground, which is where the person
 * comes back from the system's settings after changing it. A read that fails
 * is reported and answers null, which the row shows as no value. `ask` shows
 * the system's own prompt, which iOS shows once (while the status is
 * `not_determined`); the answer is the status from then on.
 */
export function useSystemNotifications(): {
  status: NotificationStatus | null;
  asking: boolean;
  ask: () => void;
} {
  const ios = useTheme().platform === "ios";
  const client = useQueryClient();
  const read = useQuery({
    queryKey: authorizationKey,
    queryFn: async (): Promise<NotificationAuthorization | null> => {
      try {
        return await appPlatform.readNotificationAuthorization({});
      } catch (error) {
        Sentry.captureException(error);
        return null;
      }
    },
    enabled: ios,
  });
  const ask = useMutation({
    mutationFn: () => appPlatform.requestNotificationAuthorization({}),
    onSuccess: (answer: r<NotificationAuthorization>) => {
      client.setQueryData(authorizationKey, answer);
    },
    onError: (error: unknown) => Sentry.captureException(error),
  });
  return {
    status: read.data?.status ?? null,
    asking: ask.isPending,
    ask: () => ask.mutate(),
  };
}
