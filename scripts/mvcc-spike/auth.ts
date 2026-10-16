import assert from "node:assert/strict";
import type { ControlAuth } from "@server/api/auth/auth";
import type { ControlDb } from "@server/common/control-db/client";
import type { ControlSchema } from "@server/common/control-db/schema";
import type { createLogger } from "@server/common/platform/logger";
import { sql, type Transaction } from "kysely";
import {
  createFakeProviderAuth,
  signInRequest,
} from "../../tests/support/fake-provider";
import {
  MVCC_AUTH_BASE_URL,
  MVCC_AUTH_SUCCESS_EMAIL,
  MVCC_AUTH_FAILURE_EMAIL,
} from "./limits";

const SUCCESS = {
  provider: "apple",
  subject: "mvcc-success-subject",
  email: MVCC_AUTH_SUCCESS_EMAIL,
} as const;
const FAILURE = {
  provider: "apple",
  subject: "mvcc-failure-subject",
  email: MVCC_AUTH_FAILURE_EMAIL,
} as const;

// A control DB whose Better Auth transactions fail after their statements ran, so a sign-in must roll back whole.
function failingCommit(inner: ControlDb): ControlDb {
  const db = new Proxy(inner.db, {
    get: (target, property) => {
      if (property === "transaction")
        return () => ({
          execute: async <T>(
            callback: r<(trx: Transaction<ControlSchema>) => Promise<T>>,
          ) =>
            target.transaction().execute(async (trx) => {
              await callback(trx);
              throw new Error("Synthetic commit failure");
            }) as Promise<T>,
        });
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    db,
    run: (query) => inner.run(query),
    batch: (queries) => inner.batch(queries),
    withWriteRetry: (fn, signal, options) =>
      inner.withWriteRetry(fn, signal, options),
    close: () => inner.close(),
  };
}

async function providerSignIn(auth: r<ControlAuth>, signal: AbortSignal) {
  const signin = await auth.handler(
    await signInRequest(MVCC_AUTH_BASE_URL, SUCCESS),
  );
  const cookie = signin.headers
    .getSetCookie()
    .map((value) => value.split(";")[0]!)
    .join("; ");
  await signin.body?.cancel();
  assert.equal(signin.status, 200);
  const session = await auth.getSession(new Headers({ cookie }), signal);
  assert.equal(session.session?.email, MVCC_AUTH_SUCCESS_EMAIL);
  assert.equal(session.session?.emailVerified, true);
  return {
    signinStatus: signin.status,
    sessionVerified: session.session?.emailVerified,
  };
}

export async function runBetterAuthCompatibility(
  control: ControlDb,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const auth = createFakeProviderAuth(control, MVCC_AUTH_BASE_URL, logger);
  const signedIn = await providerSignIn(auth, signal);
  const beforeUsers = await control.db
    .selectFrom("user")
    .select("id")
    .execute();
  const beforeAccounts = await control.db
    .selectFrom("account")
    .select("id")
    .execute();

  const failing = createFakeProviderAuth(
    failingCommit(control),
    MVCC_AUTH_BASE_URL,
    logger,
  );
  const rejected = await failing.handler(
    await signInRequest(MVCC_AUTH_BASE_URL, FAILURE),
  );
  await rejected.body?.cancel();
  assert.equal(rejected.status, 500);
  const afterUsers = await control.db.selectFrom("user").select("id").execute();
  const afterAccounts = await control.db
    .selectFrom("account")
    .select("id")
    .execute();
  assert.equal(afterUsers.length, beforeUsers.length);
  assert.equal(afterAccounts.length, beforeAccounts.length);
  return {
    ...signedIn,
    rejectedStatus: rejected.status,
    persistedUserDelta: afterUsers.length - beforeUsers.length,
    persistedAccountDelta: afterAccounts.length - beforeAccounts.length,
  };
}

export async function prepareAuthSchema(control: ControlDb) {
  await control.batch([
    sql`CREATE UNIQUE INDEX spike_auth_provider_account ON account("providerId", "accountId")`,
  ]);
  return { schemaIndexes: 1 };
}
