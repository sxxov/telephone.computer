import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import type { Kysely } from "kysely";

import {
  createControlAuth,
  type AuthEmail,
} from "../../packages/control/src/auth.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  databases.length = 0;
  directories.length = 0;
});

test("Better Auth verifies email, issues and revokes a real session", async () => {
  const directory = await makeTempDir("telephone-auth-");
  directories.push(directory);
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  databases.push(db);
  await migrateControl(db);
  const emails: AuthEmail[] = [];
  const auth = createControlAuth(
    db,
    "http://localhost:8080",
    crypto.randomUUID().replaceAll("-", ""),
    async (email: r<AuthEmail>) => {
      emails.push(email);
    },
  );

  const signUp = await auth.handler(
    new Request("http://localhost:8080/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Test Owner",
        email: "owner@example.test",
        password: "long-test-password-123",
        callbackURL: "telephone-computer://verified",
      }),
    }),
  );
  expect(signUp.status).toBe(200);
  expect(emails).toHaveLength(1);
  expect(emails[0]?.subject).toBe("Verify your email");

  const unverified = await auth.handler(
    new Request("http://localhost:8080/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "owner@example.test",
        password: "long-test-password-123",
      }),
    }),
  );
  expect(unverified.status).toBe(403);
  const verificationUrl = emails[0]?.url;
  if (verificationUrl === undefined)
    throw new Error("Verification mail missing");
  const verified = await auth.handler(new Request(verificationUrl));
  expect(verified.status).toBe(302);
  expect(verified.headers.get("location")).toBe(
    "telephone-computer://verified",
  );

  const signIn = await auth.handler(
    new Request("http://localhost:8080/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "owner@example.test",
        password: "long-test-password-123",
      }),
    }),
  );
  expect(signIn.status).toBe(200);
  const cookie = signIn.headers.get("set-cookie")?.split(";")[0];
  if (cookie === undefined) throw new Error("Sign-in cookie missing");
  const headers = new Headers({ cookie });
  const session = await auth.api.getSession({ headers });
  expect(session?.user.email).toBe("owner@example.test");

  const retainedSignIn = await auth.handler(
    new Request("http://localhost:8080/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "owner@example.test",
        password: "long-test-password-123",
      }),
    }),
  );
  expect(retainedSignIn.status).toBe(200);
  const retainedCookie = retainedSignIn.headers
    .get("set-cookie")
    ?.split(";")[0];
  if (retainedCookie === undefined)
    throw new Error("Second sign-in cookie missing");
  const retainedHeaders = new Headers({ cookie: retainedCookie });
  expect(
    await auth.api.getSession({ headers: retainedHeaders }),
  ).not.toBeNull();

  const signedOut = await auth.api.signOut({ headers });
  expect(signedOut.success).toBe(true);
  expect(await auth.api.getSession({ headers })).toBeNull();

  const requested = await auth.api.requestPasswordReset({
    body: {
      email: "owner@example.test",
      redirectTo: "telephone-computer://reset",
    },
  });
  expect(requested.status).toBe(true);
  const resetMail = emails.at(-1);
  expect(resetMail?.subject).toBe("Reset your password");
  if (resetMail === undefined) throw new Error("Reset mail missing");
  const token = new URL(resetMail.url).pathname.split("/").at(-1);
  if (token === undefined) throw new Error("Reset token missing");
  const resetLink = await auth.handler(new Request(resetMail.url));
  expect(resetLink.status).toBe(302);
  expect(resetLink.headers.get("location")).toBe(
    `telephone-computer://reset?token=${token}`,
  );
  const reset = await auth.api.resetPassword({
    body: { token, newPassword: "new-long-test-password-456" },
  });
  expect(reset.status).toBe(true);
  expect(await auth.api.getSession({ headers: retainedHeaders })).toBeNull();
  const oldPassword = await auth.handler(
    new Request("http://localhost:8080/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "owner@example.test",
        password: "long-test-password-123",
      }),
    }),
  );
  expect(oldPassword.status).toBe(401);
  const newPassword = await auth.handler(
    new Request("http://localhost:8080/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "owner@example.test",
        password: "new-long-test-password-456",
      }),
    }),
  );
  expect(newPassword.status).toBe(200);
});
