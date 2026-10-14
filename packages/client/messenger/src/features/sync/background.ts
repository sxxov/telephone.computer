import type { LocalConnection } from "@common/contracts/connector";
import type {
  ScheduleBackgroundSyncRequest,
  ScheduleBackgroundSyncResponse,
} from "@common/contracts/native/device";

export type BackgroundSyncPlatform = {
  scheduleBackgroundSync(
    request: r<ScheduleBackgroundSyncRequest>,
  ): Promise<ScheduleBackgroundSyncResponse>;
};

/**
 * The app went to the background (M4b): for each connection whose sync
 * service has work due within the background budget, the native side
 * schedules a background job that drains it, so its windows still reach
 * their groups. Returns the networks it scheduled; a failure is reported
 * and leaves the others unaffected.
 */
export async function scheduleBackgroundSync(
  platform: r<BackgroundSyncPlatform>,
  connections: readonly r<LocalConnection>[],
  report: r<(error: unknown) => void>,
): Promise<string[]> {
  const answers = await Promise.all(
    connections.map((connection: r<LocalConnection>) =>
      platform.scheduleBackgroundSync({ network: connection.network }).then(
        (answer: r<ScheduleBackgroundSyncResponse>) =>
          answer.scheduled ? [connection.network] : [],
        (error: unknown) => {
          report(error);
          return [];
        },
      ),
    ),
  );
  return answers.flat();
}
