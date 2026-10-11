import { openControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { makeControlDbFile } from "./control-db-file";

export async function makeControlDb(busyTimeoutMs = 5000) {
  const file = await makeControlDbFile();
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  try {
    const control = await openControlDb({
      url: file.url,
      busyTimeoutMs,
      logger,
    });
    return {
      ...file,
      control,
      logger,
      lines,
      cleanup: async () => {
        try {
          await control.close();
        } finally {
          await file.cleanup();
        }
      },
    };
  } catch (error) {
    await file.cleanup();
    throw error;
  }
}

export async function seedControlDb(
  control: Awaited<ReturnType<typeof openControlDb>>,
) {
  await control.withWriteRetry(
    () =>
      control.batch([
        control.db.insertInto("user").values({
          id: "owner-1",
          name: "Owner",
          email: "owner@example.test",
          emailVerified: 1,
          createdAt: "2026-10-11",
          updatedAt: "2026-10-11",
          image: null,
        }),
        control.db.insertInto("groups").values({
          id: "group-1",
          status: "active",
          name: "Group",
          owner_tenant_id: "owner-1",
          created_at: 1,
        }),
        control.db.insertInto("pilot_grants").values({
          id: "grant-1",
          tenant_id: "owner-1",
          issued_at: 1,
          consumed_group_id: null,
        }),
      ]),
    new AbortController().signal,
  );
}
