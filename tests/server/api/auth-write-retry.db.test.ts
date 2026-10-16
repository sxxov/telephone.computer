import { createClient } from "@libsql/client";
import type { createControlAuth } from "@server/api/auth/auth";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import type { ControlSchema } from "@server/common/control-db/schema";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import type { Transaction } from "kysely";
import {
  createFakeProviderAuth,
  signInRequest,
  type FakeUser,
} from "../../support/fake-provider";
import { makeJobFixture } from "../../support/job-fixture";

const baseURL = "https://auth-write-retry.invalid";
const SIGN_INS = 16;

type Fixture = Awaited<ReturnType<typeof makeJobFixture>>;

function person(index: number): FakeUser {
  return {
    provider: index % 2 === 0 ? "apple" : "google",
    subject: `subject-${index}`,
    email: `person-${index}@example.test`,
  };
}

async function signIn(
  auth: r<ReturnType<typeof createControlAuth>>,
  index: number,
) {
  return auth.handler(await signInRequest(baseURL, person(index)));
}

// One API replica: its own control DB client, opened as the API opens it.
async function openReplica(
  fixture: r<Pick<Fixture, "url" | "logger">>,
  wrap: r<(control: ControlDb) => ControlDb> = (control) => control,
) {
  const control = await openControlDb({
    url: fixture.url,
    logger: fixture.logger,
  });
  const auth = createFakeProviderAuth(wrap(control), baseURL, fixture.logger);
  return { control, auth };
}

async function emails(control: ControlDb) {
  const rows = await control.db
    .selectFrom("user")
    .select("email")
    .where("email", "like", "person-%")
    .execute();
  return rows.map((row) => row.email).sort();
}

function retries(lines: readonly string[]) {
  return lines.filter((line) => line.includes('"event":"sqlite.write_retry"'))
    .length;
}

test("16 concurrent first sign-ins through two replicas on one file all commit, each creating one user and one account", async () => {
  const fixture = await makeJobFixture();
  const replicas = [await openReplica(fixture), await openReplica(fixture)];
  try {
    const started = performance.now();
    const responses = await Promise.all(
      Array.from({ length: SIGN_INS }, (_, index) =>
        signIn(replicas[index % 2]!.auth, index),
      ),
    );
    const durationMs = performance.now() - started;
    expect(responses.map((response) => response.status)).toEqual(
      Array.from({ length: SIGN_INS }, () => 200),
    );
    expect(await emails(fixture.control)).toEqual(
      Array.from(
        { length: SIGN_INS },
        (_, index) => `person-${index}@example.test`,
      ).sort(),
    );
    const accounts = await fixture.control.db
      .selectFrom("account")
      .select("accountId")
      .execute();
    expect(accounts.map((row) => row.accountId).sort()).toEqual(
      Array.from({ length: SIGN_INS }, (_, index) => `subject-${index}`).sort(),
    );
    const nonces = await fixture.control.db
      .selectFrom("auth_nonces")
      .select("nonce_digest")
      .execute();
    expect(nonces).toHaveLength(SIGN_INS);
    createLogger({ service: "test", strict: true }).info(
      "auth.contention_completed",
      { count: SIGN_INS, attempt: retries(fixture.lines), durationMs },
    );
  } finally {
    for (const replica of replicas) await replica.control.close();
    await fixture.cleanup();
  }
});

// A control DB whose first batch (the nonce taken before anything else is written) reports itself done
// and then waits for the test to take the write lock, so the sign-in's transaction finds it held.
function lockAfterNonce(
  taken: r<ReturnType<typeof Promise.withResolvers<void>>>,
  locked: Promise<void>,
) {
  return (inner: ControlDb): ControlDb => ({
    db: inner.db,
    run: (query) => inner.run(query),
    batch: async (queries) => {
      const results = await inner.batch(queries);
      taken.resolve();
      await locked;
      return results;
    },
    withWriteRetry: (fn, signal, options) =>
      inner.withWriteRetry(fn, signal, options),
    close: () => inner.close(),
  });
}

test("a sign-in behind another writer's lock retries without blocking the event loop", async () => {
  const retried = Promise.withResolvers<void>();
  let seen = 0;
  const fixture = await makeJobFixture({
    onLog: (line) => {
      if (line.includes('"event":"sqlite.write_retry"') && ++seen === 2)
        retried.resolve();
    },
  });
  const locker = createClient({ url: fixture.url });
  const taken = Promise.withResolvers<void>();
  const locked = Promise.withResolvers<void>();
  const replica = await openReplica(
    fixture,
    lockAfterNonce(taken, locked.promise),
  );
  try {
    const response = signIn(replica.auth, 0);
    await taken.promise;
    await locker.execute("BEGIN IMMEDIATE");
    locked.resolve();
    // A native lock wait would hold this process until it timed out; the retries arrive while
    // the lock is still held, and this process then releases it.
    await retried.promise;
    await locker.execute("COMMIT");
    expect((await response).status).toBe(200);
    expect(await emails(fixture.control)).toEqual(["person-0@example.test"]);
  } finally {
    locked.resolve();
    locker.close();
    await replica.control.close();
    await fixture.cleanup();
  }
});

// The first commit fails busy after Better Auth's callback created the user and its account.
function failFirstCommit(inner: ControlDb): ControlDb {
  let failures = 1;
  const db = new Proxy(inner.db, {
    get: (target, property) => {
      if (property === "transaction")
        return () => ({
          execute: <T>(
            callback: r<(trx: Transaction<ControlSchema>) => Promise<T>>,
          ) =>
            target.transaction().execute(async (trx) => {
              const result = await callback(trx);
              if (failures-- > 0)
                throw Object.assign(new Error("Synthetic busy commit"), {
                  code: "SQLITE_BUSY",
                });
              return result;
            }),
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

test("a commit that fails busy rolls the whole sign-in back and the retry creates one user and one account", async () => {
  const fixture = await makeJobFixture();
  const replica = await openReplica(fixture, failFirstCommit);
  try {
    expect((await signIn(replica.auth, 0)).status).toBe(200);
    expect(await emails(fixture.control)).toEqual(["person-0@example.test"]);
    expect(
      await fixture.control.db.selectFrom("account").select("id").execute(),
    ).toHaveLength(1);
    expect(
      await fixture.control.db.selectFrom("session").select("id").execute(),
    ).toHaveLength(1);
    expect(retries(fixture.lines)).toBe(1);
  } finally {
    await replica.control.close();
    await fixture.cleanup();
  }
});
