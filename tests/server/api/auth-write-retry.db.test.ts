import { createClient } from "@libsql/client";
import { createControlAuth } from "@server/api/auth/auth";
import { createAuthEmailJobs } from "@server/api/auth/email-jobs";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import type { ControlSchema } from "@server/common/control-db/schema";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { type } from "arktype";
import type { Transaction } from "kysely";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";
import {
  createSeededJobRandom,
  makeJobFixture,
  makeJobRegistry,
} from "../../support/job-fixture";

const baseURL = "https://auth-write-retry.invalid";
const SIGN_UPS = 16;
const MailPayload = type({ to: "string" });

type Fixture = Awaited<ReturnType<typeof makeJobFixture>>;

function signUp(auth: r<ReturnType<typeof createControlAuth>>, index: number) {
  return auth.handler(
    new Request(`${baseURL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: `person-${index}@example.test`,
        password: "synthetic-original-password",
        name: "Synthetic person",
      }),
    }),
  );
}

// One API replica: its own control DB client, opened as the API opens it, and job lifecycle.
async function openReplica(
  fixture: r<Pick<Fixture, "url" | "clock" | "logger">>,
  seed: number,
  onEnqueued: r<() => void>,
  wrap: r<(control: ControlDb) => ControlDb> = (control) => control,
) {
  const control = await openControlDb({
    url: fixture.url,
    logger: fixture.logger,
  });
  const jobs = createJobLifecycle(
    control,
    makeJobRegistry(),
    {
      limits: {
        maxQueuedJobs: 5000,
        reapBatchSize: 100,
        retryBaseMs: 5,
        retryMaxMs: 100,
        claimOffsetMax: 0,
        enqueueBatchSize: 100,
        migrationConcurrency: 8,
      },
      random: createSeededJobRandom(seed),
      onEnqueued,
    },
    fixture.clock,
    fixture.logger,
  );
  const wrapped = wrap(control);
  const auth = createControlAuth(
    wrapped,
    { baseURL, secret: AUTH_TEST_ENV.AUTH_SECRET },
    createAuthEmailJobs(wrapped, jobs),
    fixture.logger,
  );
  return { control, auth };
}

async function mailedAddresses(control: ControlDb) {
  const rows = await control.db
    .selectFrom("jobs")
    .select("payload")
    .where("kind", "=", "send_email")
    .execute();
  return rows.map((row) => MailPayload.assert(JSON.parse(row.payload)).to);
}

function retries(lines: readonly string[]) {
  return lines.filter((line) => line.includes('"event":"sqlite.write_retry"'))
    .length;
}

test("16 concurrent sign-ups through two replicas on one file all commit, each with one email job", async () => {
  const fixture = await makeJobFixture();
  let notified = 0;
  const notify = () => {
    notified++;
  };
  const replicas = [
    await openReplica(fixture, 1, notify),
    await openReplica(fixture, 2, notify),
  ];
  try {
    const started = performance.now();
    const responses = await Promise.all(
      Array.from({ length: SIGN_UPS }, (_, index) =>
        signUp(replicas[index % 2]!.auth, index),
      ),
    );
    const durationMs = performance.now() - started;
    expect(responses.map((response) => response.status)).toEqual(
      Array.from({ length: SIGN_UPS }, () => 200),
    );
    const expected = Array.from(
      { length: SIGN_UPS },
      (_, index) => `person-${index}@example.test`,
    ).sort();
    const users = await fixture.control.db
      .selectFrom("user")
      .select("email")
      .where("email", "like", "person-%")
      .execute();
    expect(users.map((user) => user.email).sort()).toEqual(expected);
    expect((await mailedAddresses(fixture.control)).sort()).toEqual(expected);
    // Each committed attempt notified its job once; no rolled-back attempt did.
    expect(notified).toBe(SIGN_UPS);
    // The replicas contended for the write lock, so transactions were retried.
    expect(retries(fixture.lines)).toBeGreaterThan(0);
    createLogger({ service: "test", strict: true }).info(
      "auth.contention_completed",
      { count: SIGN_UPS, attempt: retries(fixture.lines), durationMs },
    );
  } finally {
    for (const replica of replicas) await replica.control.close();
    await fixture.cleanup();
  }
});

test("a sign-up behind another writer's lock retries without blocking the event loop", async () => {
  const retried = Promise.withResolvers<void>();
  let seen = 0;
  const fixture = await makeJobFixture({
    onLog: (line) => {
      if (line.includes('"event":"sqlite.write_retry"') && ++seen === 2)
        retried.resolve();
    },
  });
  const locker = createClient({ url: fixture.url });
  const replica = await openReplica(fixture, 1, () => {});
  try {
    await locker.execute("BEGIN IMMEDIATE");
    const response = signUp(replica.auth, 0);
    // A native lock wait would hold this process until it timed out; the retries arrive while
    // the lock is still held, and this process then releases it.
    await retried.promise;
    await locker.execute("COMMIT");
    expect((await response).status).toBe(200);
    expect(await mailedAddresses(fixture.control)).toEqual([
      "person-0@example.test",
    ]);
  } finally {
    locker.close();
    await replica.control.close();
    await fixture.cleanup();
  }
});

// The first commit fails busy after Better Auth's callback queued its after-commit hooks.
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

test("only the committed attempt's after-commit hooks run", async () => {
  const fixture = await makeJobFixture();
  let notified = 0;
  const replica = await openReplica(
    fixture,
    1,
    () => {
      notified++;
    },
    failFirstCommit,
  );
  try {
    expect((await signUp(replica.auth, 0)).status).toBe(200);
    expect(await mailedAddresses(fixture.control)).toEqual([
      "person-0@example.test",
    ]);
    expect(notified).toBe(1);
    expect(retries(fixture.lines)).toBe(1);
  } finally {
    await replica.control.close();
    await fixture.cleanup();
  }
});
