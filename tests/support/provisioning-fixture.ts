import { migrateControlDb } from "@server/common/control-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { fileURLToPath } from "node:url";
import { makeControlDb } from "./control-db-fixture";
import { signInAs } from "./fake-provider";
import { groupUser, seedGroupUsers, seedGroupGrant } from "./groups-fixture";
import { spawnProvisioningApi } from "./provisioning-process";
import { makeTursoPlatformFixture } from "./turso-platform-fixture";
import { makeGroupProvisioning } from "./group-provisioning";
import { createManualClock } from "./clock";

export async function makeProvisioningFixture(capacity = 100, maxAttempts = 5) {
  const control = await makeControlDb();
  const platform = makeTursoPlatformFixture();
  const processes: Awaited<ReturnType<typeof spawnProvisioningApi>>[] = [];
  try {
    await migrateControlDb(control.control.db);
    const users = await seedGroupUsers(control.control, 2);
    await control.control.run(control.control.db.deleteFrom("tenants"));
    await seedGroupGrant(
      control.control,
      users[0]!.userId,
      "provisioning-grant",
    );
    const root = fileURLToPath(new URL("./tenants/", control.url));
    const file = await createFileTenantDbProvider(root);
    // The fixture's own clock: a test sets it to claim a job the API's clock has not reached.
    const clock = createManualClock(1000);
    const jobs = makeGroupProvisioning(
      control.control,
      clock,
      control.logger,
      capacity,
    ).jobs;
    const start = async (now = 1000, migrationFault = false, waitMs = 0) => {
      const api = await spawnProvisioningApi({
        url: control.url,
        root,
        platform: platform.fake.url.href,
        now,
        capacity,
        maxAttempts,
        migrationFault,
        readyWaitMs: waitMs,
      });
      processes.push(api);
      return api;
    };
    return {
      ...control,
      platform,
      file,
      users,
      start,
      jobs,
      clock,
      signIn: async (
        newSession: r<
          Awaited<ReturnType<typeof spawnProvisioningApi>>["newSession"]
        >,
        index = 0,
      ) => {
        const request = newSession();
        const response = await signInAs(
          request,
          groupUser(users[index]!.email),
        );
        await response.arrayBuffer();
        if (response.status !== 200)
          throw new Error("Provisioning fixture sign-in failed");
        return request;
      },
      cleanup: async () => {
        platform.fake.releaseCreate();
        try {
          const results = await Promise.allSettled(
            processes.map((api) => api.stop()),
          );
          const failed = results.find((result) => result.status === "rejected");
          if (failed?.status === "rejected") throw failed.reason;
        } finally {
          await platform.cleanup();
          await control.cleanup();
        }
      },
    };
  } catch (error) {
    await platform.cleanup();
    await control.cleanup();
    throw error;
  }
}
