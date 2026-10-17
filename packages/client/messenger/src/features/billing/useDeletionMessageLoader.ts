import * as Sentry from "@sentry/react-native";
import type { AppApi } from "../../api/app";
import { useTheme } from "../../ui/theme/useTheme";
import { loadConfirmationMessage } from "./deletion-note";
import { readSubscriptions } from "./requests";

/**
 * Reads what the account deletion's confirmation says (P3-22) when it is called, which the confirmation does as
 * it opens: Settings makes no request for it before then.
 */
export function useDeletionMessageLoader(
  account: r<{ readonly api: AppApi }>,
): () => Promise<string> {
  const { platform } = useTheme();
  return () =>
    loadConfirmationMessage({
      read: () => readSubscriptions(account.api.client),
      platform,
      report: (error) => Sentry.captureException(error),
    });
}
