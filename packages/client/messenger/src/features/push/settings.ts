import type {
  EmptyPlatformRequest,
  NotificationSettings,
  SetNotificationSettingsRequest,
} from "@common/contracts/native/device";

export type SettingsPlatform = {
  readNotificationSettings(
    request: r<EmptyPlatformRequest>,
  ): Promise<NotificationSettings>;
  setNotificationSettings(
    request: r<SetNotificationSettingsRequest>,
  ): Promise<NotificationSettings>;
};

/** The part of TanStack's QueryClient a saved setting updates. */
export interface SettingsCache {
  setQueryData(queryKey: readonly unknown[], data: unknown): unknown;
}

const notificationKeys = {
  settings: ["notifications", "settings"] as const,
};

/** This phone's notification setting (C61), which the native side keeps. */
export function notificationSettingsQuery(platform: r<SettingsPlatform>) {
  return {
    queryKey: notificationKeys.settings,
    queryFn: () => platform.readNotificationSettings({}),
  };
}

/** Saves whether notifications show the sender and a preview, and shows what the native side kept. */
export async function setPreviews(
  platform: r<SettingsPlatform>,
  cache: SettingsCache,
  previews: boolean,
): Promise<NotificationSettings> {
  const saved = await platform.setNotificationSettings({ previews });
  cache.setQueryData(notificationKeys.settings, saved);
  return saved;
}
