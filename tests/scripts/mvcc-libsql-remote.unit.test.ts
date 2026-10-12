import { expect, test } from "bun:test";
import { sql } from "kysely";
import { createLogger } from "@server/common/platform/logger";
import { openLibsqlRemoteControlDb } from "../../scripts/mvcc-spike/libsql-remote-client";

const logger = createLogger({ service: "mvcc_deadline_test", sink: () => {} });
const options = {
  url: "https://spike.invalid",
  authToken: "noncredential-test-token",
  queryTimeoutMs: 10,
  logger,
};

function createStalledRequest() {
  const entered = Promise.withResolvers<Request>();
  let count = 0;
  const request = (input: Request): Promise<Response> => {
    count++;
    entered.resolve(input);
    return new Promise((_resolve, reject) => {
      if (input.signal.aborted) reject(input.signal.reason);
      else
        input.signal.addEventListener(
          "abort",
          () => reject(input.signal.reason),
          { once: true },
        );
    });
  };
  return { request, entered: entered.promise, count: () => count };
}

for (const operation of ["run", "batch"] as const) {
  test(`remote libSQL ${operation} aborts a stalled fetch and closes without further requests`, async () => {
    const stalled = createStalledRequest();
    const control = await openLibsqlRemoteControlDb(options, stalled.request);
    try {
      const query =
        operation === "run"
          ? control.run(sql`SELECT 1`)
          : control.batch([sql`SELECT 1`]);
      const rejected = expect(query).rejects.toThrow();
      const observed = await stalled.entered;
      await rejected;
      expect(observed.signal.aborted).toBe(true);
      expect(observed.signal.reason).toMatchObject({ name: "TimeoutError" });
      const requestCount = stalled.count();
      expect(requestCount).toBeGreaterThan(0);
      await control.close();
      await expect(control.run(sql`SELECT 1`)).rejects.toThrow();
      expect(stalled.count()).toBe(requestCount);
    } finally {
      await control.close();
    }
  });
}

test("remote libSQL can close before its first query without fetching", async () => {
  const stalled = createStalledRequest();
  const control = await openLibsqlRemoteControlDb(options, stalled.request);
  try {
    expect(stalled.count()).toBe(0);
    await control.close();
    await expect(control.batch([sql`SELECT 1`])).rejects.toThrow();
    expect(stalled.count()).toBe(0);
  } finally {
    await control.close();
  }
});
