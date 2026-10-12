import { Unauthenticated } from "@common/contracts/http/errors";
import { Me } from "@common/contracts/http/me";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { createManualClock } from "../../support/clock";
import { seedControlDb } from "../../support/control-db-fixture";
import { makeJobRegistry } from "../../support/job-fixture";
import { spawnAuthApi } from "../../support/auth-harness-process";

const email = "person@example.test";
const password = "synthetic-original-password";
const changedPassword = "synthetic-changed-password";

async function readMe(response: Response) {
  const parsed = parseResponse(Me, await response.json());
  if (parsed instanceof type.errors || "kind" in parsed)
    throw new Error("Invalid Me response");
  return {
    userId: parsed.userId,
    email: parsed.email,
    emailVerified: parsed.emailVerified,
  };
}

test("HTTPS auth verifies signup mail, refuses unverified signin and protects me through signout", async () => {
  const api = await spawnAuthApi();
  try {
    expect((await api.request("/v2/me")).status).toBe(401);
    expect((await api.request("/v2/missing")).status).toBe(401);
    expect(
      (
        await api.request("/api/auth/sign-up/email", {
          email,
          password,
          name: "Synthetic person",
        })
      ).status,
    ).toBe(200);
    const first = await api.nextMail();
    await api.waitForLog("job.complete", 1);
    const jobs = await api.control.db.selectFrom("jobs").selectAll().execute();
    expect(jobs.length).toBe(1);
    expect(jobs[0]?.kind).toBe("send_email");
    expect(jobs[0]?.state).toBe("succeeded");
    expect(jobs[0]?.payload).toBe("{}");
    expect(first.template).toBe("verify_email");
    expect(first.to === email).toBe(true);
    expect(new URL(first.url).origin === api.origin).toBe(true);
    expect(
      (await api.request("/api/auth/sign-in/email", { email, password }))
        .status,
    ).toBe(403);
    expect((await api.nextMail()).template).toBe("verify_email");
    await api.waitForLog("job.complete", 2);
    expect((await api.request(first.url)).status).toBe(302);
    expect(
      (await api.request("/api/auth/sign-in/email", { email, password }))
        .status,
    ).toBe(200);
    const meResponse = await api.request("/v2/me");
    expect(meResponse.status).toBe(200);
    const me = await readMe(meResponse);
    expect(me.userId.length > 0).toBe(true);
    expect(me.email === email).toBe(true);
    expect(me.emailVerified).toBe(true);
    expect((await api.request("/api/auth/sign-out", {})).status).toBe(200);
    const denied = await api.request("/v2/me");
    expect(denied.status).toBe(401);
    expect(parseResponse(Unauthenticated, await denied.json())).toEqual({
      kind: "unauthenticated",
    });
    expect(
      api.lines.some(
        (line) =>
          line.includes(email) ||
          line.includes(password) ||
          line.includes(first.url),
      ),
    ).toBe(false);
  } finally {
    await api.cleanup();
  }
});

test("a failed mail transport retries with injected backoff and clears payload at final failure", async () => {
  const api = await spawnAuthApi({ failures: 3 });
  try {
    expect(
      (
        await api.request("/api/auth/sign-up/email", {
          email,
          password,
          name: "Synthetic person",
        })
      ).status,
    ).toBe(200);
    await api.waitForLog("job.fail", 1);
    const first = await api.control.db
      .selectFrom("jobs")
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(first.attempt).toBe(1);
    expect(first.state).toBe("queued");
    expect(first.run_after).toBe(1005);
    api.advance(5);
    await api.waitForLog("job.fail", 2);
    const second = await api.control.db
      .selectFrom("jobs")
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(second.id).toBe(first.id);
    expect(second.attempt).toBe(2);
    expect(second.run_after).toBe(1015);
    api.advance(10);
    await api.waitForLog("job.fail", 3);
    const final = await api.control.db
      .selectFrom("jobs")
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(final.id).toBe(first.id);
    expect(final.state).toBe("failed_final");
    expect(final.attempt).toBe(final.max_attempts);
    expect(final.payload).toBe("{}");
    expect(
      await api.control.db.selectFrom("jobs").select("id").execute(),
    ).toHaveLength(1);
    expect(
      api.lines.filter((line) =>
        line.includes('"event":"job.control_handler_failed"'),
      ),
    ).toHaveLength(3);
    expect(
      api.lines.some(
        (line) =>
          line.includes(email) ||
          line.includes(password) ||
          line.includes("Synthetic mail failure"),
      ),
    ).toBe(false);
  } finally {
    await api.cleanup();
  }
});

test("a durable email enqueue failure surfaces before a successful auth acknowledgement", async () => {
  const api = await spawnAuthApi({ capacity: 1 });
  const refusedEmail = "refused-person@example.test";
  try {
    await seedControlDb(api.control);
    // An unverified account whose verification mail went out before the queue filled.
    expect(
      (
        await api.request("/api/auth/sign-up/email", {
          email,
          password,
          name: "Synthetic person",
        })
      ).status,
    ).toBe(200);
    await api.nextMail();
    await api.waitForLog("job.complete", 1);
    const jobs = createJobLifecycle(
      api.control,
      makeJobRegistry(),
      {
        limits: {
          maxQueuedJobs: 1,
          reapBatchSize: 10,
          retryBaseMs: 10,
          retryMaxMs: 100,
          claimOffsetMax: 0,
          enqueueBatchSize: 100,
          migrationConcurrency: 8,
        },
        random: () => 0.5,
      },
      createManualClock(1000),
      api.logger,
    );
    expect(
      (
        await jobs.enqueue(
          {
            kind: "apply_outbox",
            payload: { tenantId: "owner-1" },
            idempotencyKey: "occupied-auth-queue",
            priority: 0,
          },
          new AbortController().signal,
        )
      ).kind,
    ).toBe("enqueued");
    // The verification job commits with the account or not at all.
    expect(
      (
        await api.request("/api/auth/sign-up/email", {
          email: refusedEmail,
          password,
          name: "Synthetic person",
        })
      ).status,
    ).toBe(500);
    expect(
      await api.control.db
        .selectFrom("user")
        .select("id")
        .where("email", "=", refusedEmail)
        .execute(),
    ).toEqual([]);
    expect(
      (await api.request("/api/auth/sign-in/email", { email, password }))
        .status,
    ).toBe(500);
    expect(
      (
        await api.request("/api/auth/request-password-reset", {
          email,
          redirectTo: `${api.origin}/reset-complete`,
        })
      ).status,
    ).toBe(500);
    const remaining = await api.control.db
      .selectFrom("jobs")
      .select(["kind", "state"])
      .where("state", "!=", "succeeded")
      .execute();
    expect(remaining).toEqual([{ kind: "apply_outbox", state: "queued" }]);
    expect(
      api.lines.some((line) => line.includes('"event":"http.unhandled_error"')),
    ).toBe(true);
    expect(
      api.lines.some(
        (line) =>
          line.includes(email) ||
          line.includes(refusedEmail) ||
          line.includes(password) ||
          line.includes("/reset-complete"),
      ),
    ).toBe(false);
  } finally {
    await api.cleanup();
  }
});

test("HTTPS password reset consumes the captured link and revokes multiple existing sessions", async () => {
  const api = await spawnAuthApi();
  try {
    expect(
      (
        await api.request("/api/auth/sign-up/email", {
          email,
          password,
          name: "Synthetic person",
        })
      ).status,
    ).toBe(200);
    const verification = await api.nextMail();
    await api.waitForLog("job.complete", 1);
    expect((await api.request(verification.url)).status).toBe(302);
    const second = api.newSession();
    expect(
      (await api.request("/api/auth/sign-in/email", { email, password }))
        .status,
    ).toBe(200);
    expect(
      (await second("/api/auth/sign-in/email", { email, password })).status,
    ).toBe(200);
    expect((await api.request("/v2/me")).status).toBe(200);
    expect((await second("/v2/me")).status).toBe(200);
    expect(
      (await api.control.db.selectFrom("session").select("id").execute())
        .length >= 2,
    ).toBe(true);
    expect(
      (
        await api.request("/api/auth/request-password-reset", {
          email,
          redirectTo: `${api.origin}/reset-complete`,
        })
      ).status,
    ).toBe(200);
    const mail = await api.nextMail();
    await api.waitForLog("job.complete", 2);
    expect(mail.template).toBe("reset_password");
    expect(mail.to === email).toBe(true);
    expect(new URL(mail.url).origin === api.origin).toBe(true);
    const replay = await api.request(mail.url);
    expect(replay.status).toBe(302);
    const location = replay.headers.get("Location");
    if (location === null) throw new Error("Reset link did not redirect");
    const token = new URL(location).searchParams.get("token");
    if (token === null) throw new Error("Reset link did not provide a token");
    expect(
      (
        await api.request("/api/auth/reset-password", {
          token,
          newPassword: changedPassword,
        })
      ).status,
    ).toBe(200);
    expect((await api.request("/v2/me")).status).toBe(401);
    expect((await second("/v2/me")).status).toBe(401);
    expect(
      await api.control.db.selectFrom("session").select("id").execute(),
    ).toHaveLength(0);
    expect(
      (
        await api.request("/api/auth/reset-password", {
          token,
          newPassword: changedPassword,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.request("/api/auth/sign-in/email", {
          email,
          password: changedPassword,
        })
      ).status,
    ).toBe(200);
    expect((await readMe(await api.request("/v2/me"))).emailVerified).toBe(
      true,
    );
    expect(
      api.lines.some(
        (line) =>
          line.includes(email) ||
          line.includes(password) ||
          line.includes(changedPassword) ||
          line.includes(mail.url) ||
          line.includes(token),
      ),
    ).toBe(false);
  } finally {
    await api.cleanup();
  }
});
