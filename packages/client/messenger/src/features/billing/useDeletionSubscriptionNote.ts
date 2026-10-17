import { useQuery } from "@tanstack/react-query";
import type { AppApi } from "../../api/app";
import { useTheme } from "../../ui/theme/useTheme";
import { readSubscriptions } from "./requests";
import { deletionSubscriptionNote } from "./text";

/**
 * What the account deletion's confirmation says about the person's store subscriptions (P3-22): read from the
 * server's list when it answers, and the phone's own store's words while it has not.
 */
export function useDeletionSubscriptionNote(
  account: r<{ readonly api: AppApi; readonly userId: string }>,
): string {
  const { platform } = useTheme();
  const subscriptions = useQuery({
    queryKey: ["billing", account.userId, "subscriptions"],
    queryFn: ({ signal }) => readSubscriptions(account.api.client, signal),
  });
  return deletionSubscriptionNote(subscriptions.data ?? null, platform);
}
