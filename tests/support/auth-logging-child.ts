import { createControlAuth } from "@server/api/auth/auth";
import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createLogger } from "@server/common/platform/logger";
import assert from "node:assert/strict";
import { SqliteQueryCompiler } from "kysely";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import { makeControlDb } from "./control-db-fixture";

const credentialMarker = "seeded-auth-credential-marker";
const baseURL = "https://auth-logging.invalid";
const logger = createLogger({ service: "auth_logging_test" });
const fixture = await makeControlDb();
try {
  await migrateControlDb(fixture.control.db);
  let faults = 0;
  const compiler = new SqliteQueryCompiler();
  const leaks = (compiled: r<{ parameters: readonly unknown[] }>) =>
    compiled.parameters.includes("person@example.test");
  // Better Auth's statements reach the control DB through run, and its transactions through db.
  const control: ControlDb = {
    db: fixture.control.db.withPlugin({
      transformQuery: ({ node, queryId }) => {
        if (leaks(compiler.compileQuery(node, queryId))) {
          faults++;
          throw new Error(credentialMarker);
        }
        return node;
      },
      transformResult: async ({ result }) => result,
    }),
    run: async (query) => {
      if ("parameters" in query && leaks(query)) {
        faults++;
        throw new Error(credentialMarker);
      }
      return fixture.control.run(query);
    },
    batch: fixture.control.batch.bind(fixture.control),
    withWriteRetry: fixture.control.withWriteRetry.bind(fixture.control),
    close: fixture.control.close.bind(fixture.control),
  };
  const auth = createControlAuth(
    control,
    { baseURL, secret: AUTH_TEST_ENV.AUTH_SECRET },
    () => Promise.resolve(),
    logger,
  );
  const unexpected = await auth.handler(
    new Request(`${baseURL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "person@example.test",
        password: "synthetic-password",
      }),
    }),
  );
  assert.equal(unexpected.status, 500);
  assert.equal(unexpected.statusText, "Internal Server Error");
  assert.equal(unexpected.body, null);
  assert.equal(await unexpected.text(), "");
  assert(faults > 0);
  const users = await fixture.control.db
    .selectFrom("user")
    .select("id")
    .execute();
  const accounts = await fixture.control.db
    .selectFrom("account")
    .select("id")
    .execute();
  assert.equal(users.length, 0);
  assert.equal(accounts.length, 0);
  logger.info("auth.logging_receipt", {
    kind: "unexpected",
    status: unexpected.status,
    bytes: 0,
    count: faults,
  });
  const expectedAuth = createControlAuth(
    fixture.control,
    { baseURL, secret: AUTH_TEST_ENV.AUTH_SECRET },
    () => Promise.resolve(),
    logger,
  );
  const expected = await expectedAuth.handler(
    new Request(`${baseURL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "person@example.test",
      }),
    }),
  );
  assert.equal(expected.status, 400);
  const body = await expected.text();
  assert(body.length > 0);
  assert.equal(typeof JSON.parse(body), "object");
  logger.info("auth.logging_receipt", {
    kind: "expected",
    status: expected.status,
    bytes: body.length,
  });
} finally {
  await fixture.cleanup();
}
