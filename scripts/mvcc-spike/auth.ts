import assert from "node:assert/strict";
import { createControlAuth, type ControlAuth } from "@server/api/auth/auth";
import type { ControlDb } from "@server/common/control-db/client";
import type { createLogger } from "@server/common/platform/logger";
import { sql } from "kysely";
import { AUTH_TEST_ENV } from "../../tests/support/auth-harness-env";
import {
  MVCC_AUTH_BASE_URL,
  MVCC_AUTH_SUCCESS_EMAIL,
  MVCC_AUTH_FAILURE_EMAIL,
  MVCC_AUTH_PASSWORD,
} from "./limits";

function postAuth(
  auth: r<ControlAuth>,
  path: string,
  body: r<Record<string, string>>,
  signal: AbortSignal,
) {
  return auth.handler(
    new Request(`${MVCC_AUTH_BASE_URL}/api/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }),
  );
}

async function verifiedSignup(
  auth: r<ControlAuth>,
  mail: r<readonly { url: string; template: string }[]>,
  signal: AbortSignal,
) {
  const signup = await postAuth(
    auth,
    "sign-up/email",
    {
      email: MVCC_AUTH_SUCCESS_EMAIL,
      password: MVCC_AUTH_PASSWORD,
      name: "Synthetic spike user",
    },
    signal,
  );
  await signup.body?.cancel();
  assert.equal(signup.status, 200);
  assert.equal(mail.length, 1);
  assert.equal(mail[0]!.template, "verify_email");
  const verification = await auth.handler(
    new Request(mail[0]!.url, { signal }),
  );
  await verification.body?.cancel();
  assert.equal(verification.status, 302);
  const signin = await postAuth(
    auth,
    "sign-in/email",
    {
      email: MVCC_AUTH_SUCCESS_EMAIL,
      password: MVCC_AUTH_PASSWORD,
    },
    signal,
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
    signupStatus: signup.status,
    verificationStatus: verification.status,
    signinStatus: signin.status,
    sessionVerified: session.session?.emailVerified,
  };
}

export async function runBetterAuthCompatibility(
  control: ControlDb,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const mail: { url: string; template: string }[] = [];
  const auth = createControlAuth(
    control,
    { baseURL: MVCC_AUTH_BASE_URL, secret: AUTH_TEST_ENV.AUTH_SECRET },
    (email) => {
      mail.push({ url: email.url, template: email.template });
      return Promise.resolve();
    },
    logger,
  );
  const verified = await verifiedSignup(auth, mail, signal);
  const beforeUsers = await control.db
    .selectFrom("user")
    .select("id")
    .execute();
  const beforeAccounts = await control.db
    .selectFrom("account")
    .select("id")
    .execute();
  const beforeMail = mail.length;

  const rejected = await postAuth(
    auth,
    "sign-up/email",
    {
      email: MVCC_AUTH_FAILURE_EMAIL,
      password: MVCC_AUTH_PASSWORD,
      name: "Synthetic rejected user",
    },
    signal,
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
  assert.equal(mail.length, beforeMail);
  return {
    ...verified,
    rejectedStatus: rejected.status,
    persistedUserDelta: afterUsers.length - beforeUsers.length,
    persistedAccountDelta: afterAccounts.length - beforeAccounts.length,
    rejectedMailDelta: mail.length - beforeMail,
  };
}

export async function prepareAuthSchema(control: ControlDb) {
  await control.batch([
    sql`CREATE UNIQUE INDEX spike_auth_credential ON account("providerId") WHERE "providerId" = 'credential'`,
  ]);
  return { schemaIndexes: 1 };
}
