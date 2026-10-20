import { Unauthenticated } from "@common/contracts/http/errors";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { createHmac } from "node:crypto";
import type { ControlDb } from "@server/common/control-db/client";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";
import {
  spawnAuthApi,
  type createAuthRequest,
} from "../../support/auth-harness-process";
import { signInAs, type FakeUser } from "../../support/fake-provider";

// A session cookie the API cannot use answers 401, so the app signs the person in again, and never 500 (FT-13):
// an earlier stack's session whose row this database lacks, one signed with another stack's secret, and a
// session that goes away while the library refreshes it.
const person: FakeUser = {
  provider: "apple",
  subject: "apple-subject-stale",
  email: "stale@example.test",
};
const DAY_MS = 24 * 3600 * 1000;
// Every /v2 route passes the same session middleware; these are the ones that answered 500.
const SEARCH = "/v2/memories/search?q=dentist";
const ROUTES = ["/v2/me", SEARCH, "/v2/memories/m1"];

/** The session cookie a sign-in sets: its name and its value as sent back, `token.signature`. */
async function signedInCookie(response: Response) {
  await response.arrayBuffer();
  const pair = response.headers
    .getSetCookie()
    .map((header) => header.split(";", 1)[0]!)
    .find((candidate) => candidate.includes("session_token="));
  if (pair === undefined) throw new Error("Sign-in set no session cookie");
  const separator = pair.indexOf("=");
  return { name: pair.slice(0, separator), value: pair.slice(separator + 1) };
}

/** The cookie value re-signed with another secret: the same token, a signature the API does not accept. */
function signedWithAnother(value: string, secret: string) {
  const signed = decodeURIComponent(value);
  const token = signed.slice(0, signed.lastIndexOf("."));
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  return encodeURIComponent(`${token}.${signature}`);
}

/** The session is old enough that the next read refreshes it, as one from an earlier run is. */
async function ageSession(control: ControlDb) {
  await control.db
    .updateTable("session")
    .set({ expiresAt: new Date(Date.now() + 5 * DAY_MS).toISOString() })
    .execute();
}

async function expectSignedOut(
  request: ReturnType<typeof createAuthRequest>,
  paths: readonly string[],
) {
  for (const path of paths) {
    const response = await request(path);
    expect({ path, status: response.status }).toEqual({ path, status: 401 });
    expect(parseResponse(Unauthenticated, await response.json())).toEqual({
      kind: "unauthenticated",
    });
  }
}

test("a well-formed session cookie for a session this database lacks answers 401", async () => {
  const api = await spawnAuthApi();
  try {
    const cookie = await signedInCookie(await signInAs(api.request, person));
    expect((await api.request("/v2/me")).status).toBe(200);
    await api.control.db.deleteFrom("session").execute();
    await expectSignedOut(
      api.newSession({ [cookie.name]: cookie.value }),
      ROUTES,
    );
  } finally {
    await api.cleanup();
  }
});

test("a session cookie signed with another secret answers 401, and the session's own cookie still works", async () => {
  const api = await spawnAuthApi();
  try {
    const cookie = await signedInCookie(await signInAs(api.request, person));
    const foreign = signedWithAnother(
      cookie.value,
      `${AUTH_TEST_ENV.AUTH_SECRET}-of-another-stack`,
    );
    expect(foreign).not.toBe(cookie.value);
    await expectSignedOut(api.newSession({ [cookie.name]: foreign }), ROUTES);
    expect((await api.request("/v2/me")).status).toBe(200);
  } finally {
    await api.cleanup();
  }
});

test("a session that goes away while the library refreshes it answers 401 and logs it without the cookie", async () => {
  const api = await spawnAuthApi();
  try {
    const cookie = await signedInCookie(await signInAs(api.request, person));
    await ageSession(api.control);
    // Another request signs the person out between the library's read of the session and its refresh.
    await api.control.run(
      sql.raw(
        "CREATE TRIGGER revoked_on_refresh BEFORE UPDATE ON session BEGIN DELETE FROM session WHERE id = old.id; END",
      ),
    );
    await expectSignedOut(api.newSession({ [cookie.name]: cookie.value }), [
      SEARCH,
    ]);
    await api.waitForLog("auth.session_rejected", 1);
    const logged = api.lines.join("\n");
    expect(logged).toContain('"code":"session_gone"');
    expect(logged).not.toContain(decodeURIComponent(cookie.value));
    expect(logged).not.toContain(cookie.value);
    expect(logged).not.toContain("http.unhandled_error");
  } finally {
    await api.cleanup();
  }
});

test("a database failure while the library refreshes a session stays a 500", async () => {
  const api = await spawnAuthApi();
  try {
    const cookie = await signedInCookie(await signInAs(api.request, person));
    await ageSession(api.control);
    await api.control.run(
      sql.raw(
        "CREATE TRIGGER refresh_fails BEFORE UPDATE ON session BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END",
      ),
    );
    const response = await api.newSession({ [cookie.name]: cookie.value })(
      SEARCH,
    );
    expect(response.status).toBe(500);
    await api.waitForLog("http.unhandled_error", 1);
    expect(api.lines.join("\n")).not.toContain("auth.session_rejected");
  } finally {
    await api.cleanup();
  }
});
