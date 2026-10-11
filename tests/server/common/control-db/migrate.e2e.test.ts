import { openControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { makeControlDbFile } from "../../../support/control-db-file";
import { AUTH_TEST_ENV } from "../../../support/auth-harness-env";

test("the actual migration CLI creates a fresh database and exits successfully", async () => {
  const file = await makeControlDbFile();
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(
        new URL(
          "../../../../packages/server/api/src/migrate.ts",
          import.meta.url,
        ),
      ),
    ],
    {
      cwd: fileURLToPath(new URL("../../../../", import.meta.url)),
      env: {
        ...AUTH_TEST_ENV,
        PORT: "0",
        PRIVATE_PORT: "0",
        MIN_APP_VERSION: "1.2.3",
        SHUTDOWN_GRACE_MS: "2000",
        CONTROL_DB_URL: file.url,
        TENANT_DB_FILE_ROOT: fileURLToPath(new URL("./tenants/", file.url)),
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  try {
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect(code, stdout).toBe(0);
    expect(stderr).toBe("");
    const control = await openControlDb({
      url: file.url,
      logger: createLogger({ service: "test", strict: true }),
    });
    try {
      expect(await migrateControlDb(control.db)).toBe(0);
      expect(
        await control.db.selectFrom("groups").selectAll().execute(),
      ).toEqual([]);
      expect(await control.db.selectFrom("jobs").selectAll().execute()).toEqual(
        [],
      );
    } finally {
      await control.close();
    }
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    try {
      await child.exited;
    } finally {
      await file.cleanup();
    }
  }
});
