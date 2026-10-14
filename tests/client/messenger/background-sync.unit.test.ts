import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import type { ScheduleBackgroundSyncRequest } from "@common/contracts/native/device";
import { scheduleBackgroundSync } from "../../../packages/client/messenger/src/features/sync/background";

const connection = (network: LocalConnection["network"]): LocalConnection => ({
  version: 1,
  network,
  connectionId: `connection-${network}`,
  generation: "generation-1",
});

test("going to the background asks each connection's native side to drain the sync work left", async () => {
  const asked: ScheduleBackgroundSyncRequest[] = [];
  const failure = new Error("native module unavailable");
  const platform = {
    scheduleBackgroundSync: (request: r<ScheduleBackgroundSyncRequest>) => {
      asked.push({ ...request });
      if (request.network === "instagram") return Promise.reject(failure);
      return Promise.resolve({ scheduled: request.network === "whatsapp" });
    },
  };
  const reported: unknown[] = [];
  const scheduled = await scheduleBackgroundSync(
    platform,
    [
      connection("whatsapp"),
      connection("facebook_messenger"),
      connection("instagram"),
    ],
    (error: unknown) => reported.push(error),
  );
  // Only the network with work due was scheduled; nothing else is named, and a failure stays local.
  expect(scheduled).toEqual(["whatsapp"]);
  expect(asked).toEqual([
    { network: "whatsapp" },
    { network: "facebook_messenger" },
    { network: "instagram" },
  ]);
  expect(reported).toEqual([failure]);
});
