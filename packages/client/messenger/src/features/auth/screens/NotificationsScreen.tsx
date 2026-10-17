import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking } from "react-native";
import { useAskForNotifications } from "../api";
import { NotificationsPage } from "../components/NotificationsPage";
import { pathAfter } from "../first-run";

/**
 * FTUE09's screen. Turning notifications on, refusing at the system's prompt
 * and "Not now" all go on to "First Space": the answer never stops the first
 * run. Only a question the system will not ask again stays, to offer its
 * settings.
 */
export function NotificationsScreen() {
  const router = useRouter();
  const [blocked, setBlocked] = useState(false);
  const goOn = () => router.push(pathAfter("notifications"));
  const ask = useAskForNotifications((result) => {
    if (result === "blocked") setBlocked(true);
    else goOn();
  });
  return (
    <NotificationsPage
      asking={ask.isPending}
      blocked={blocked}
      onTurnOn={() => ask.mutate()}
      onOpenSettings={() => {
        Linking.openSettings().catch((error: unknown) =>
          Sentry.captureException(error),
        );
      }}
      onSkip={goOn}
    />
  );
}
