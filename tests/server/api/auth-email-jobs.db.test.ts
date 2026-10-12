import { createControlAuth, type EnqueueEmail } from "@server/api/auth/auth";
import { createAuthEmailJobs } from "@server/api/auth/email-jobs";
import { AppError } from "@server/common/platform/errors";
import { expect, test } from "bun:test";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";
import { makeJobFixture } from "../../support/job-fixture";

const baseURL = "https://auth-email-jobs.invalid";
const email = {
  template: "verify_email" as const,
  to: "person@example.test",
  url: `${baseURL}/api/auth/verify-email?token=synthetic`,
};

function signUp(auth: r<ReturnType<typeof createControlAuth>>) {
  return auth.handler(
    new Request(`${baseURL}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: email.to,
        password: "synthetic-original-password",
        name: "Synthetic person",
      }),
    }),
  );
}

test("a sign-up writes its verification job on the account transaction", async () => {
  const fixture = await makeJobFixture();
  try {
    const jobs = createAuthEmailJobs(fixture.control, fixture.jobs);
    const calls: boolean[] = [];
    const recording: EnqueueEmail = (mail, signal, transaction) => {
      calls.push(transaction !== undefined);
      return jobs(mail, signal, transaction);
    };
    const auth = createControlAuth(
      fixture.control,
      { baseURL, secret: AUTH_TEST_ENV.AUTH_SECRET },
      recording,
      fixture.logger,
    );
    const response = await signUp(auth);
    expect(response.status).toBe(200);
    expect(calls).toEqual([true]);
    const rows = await fixture.control.db
      .selectFrom("jobs")
      .select(["kind", "state"])
      .where("kind", "=", "send_email")
      .execute();
    expect(rows).toEqual([{ kind: "send_email", state: "queued" }]);
    expect(
      fixture.lines.some((line) => line.includes('"event":"job.enqueue"')),
    ).toBe(true);
  } finally {
    await fixture.cleanup();
  }
});

test("a rolled back account transaction leaves no verification job", async () => {
  const fixture = await makeJobFixture();
  try {
    const jobs = createAuthEmailJobs(fixture.control, fixture.jobs);
    const failure = new Error("Synthetic account failure");
    let committed: unknown;
    await expect(
      fixture.control.db.transaction().execute(async (transaction) => {
        committed = await jobs(email, fixture.signal, transaction);
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(typeof committed).toBe("function");
    expect(
      await fixture.control.db.selectFrom("jobs").select("id").execute(),
    ).toEqual([]);
    await fixture.control.db.transaction().execute(async (transaction) => {
      committed = await jobs(email, fixture.signal, transaction);
    });
    expect(
      await fixture.control.db.selectFrom("jobs").select("kind").execute(),
    ).toEqual([{ kind: "send_email" }]);
  } finally {
    await fixture.cleanup();
  }
});

test("a full queue refuses the verification job inside the transaction", async () => {
  const fixture = await makeJobFixture({ maxQueuedJobs: 1 });
  try {
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        payload: { tenantId: "owner-1" },
        idempotencyKey: "occupied-auth-queue",
        priority: 0,
      },
      fixture.signal,
    );
    const jobs = createAuthEmailJobs(fixture.control, fixture.jobs);
    const refused = fixture.control.db
      .transaction()
      .execute((transaction) => jobs(email, fixture.signal, transaction));
    await expect(refused).rejects.toBeInstanceOf(AppError);
    await expect(refused).rejects.toMatchObject({ code: "email_queue_full" });
    expect(
      await fixture.control.db.selectFrom("jobs").select("kind").execute(),
    ).toEqual([{ kind: "apply_outbox" }]);
  } finally {
    await fixture.cleanup();
  }
});
