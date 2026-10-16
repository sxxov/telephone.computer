import { expect, test } from "bun:test";
import { migrateControlDb } from "@server/common/control-db/migrate";
import {
  createFakeProviderAuth,
  signInRequest,
  type FakeUser,
} from "../../support/fake-provider";
import { makeControlDb } from "../../support/control-db-fixture";

const baseURL = "https://auth-providers.invalid";
const apple: FakeUser = {
  provider: "apple",
  subject: "apple-subject",
  email: "person@example.test",
};
const google: FakeUser = { ...apple, provider: "google", subject: "g-subject" };

test("a provider with no client id is left out and answers 404, while the other signs in", async () => {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const auth = createFakeProviderAuth(
      fixture.control,
      baseURL,
      fixture.logger,
      {
        apple: ["computer.telephone.messenger"],
        google: [],
      },
    );
    const refused = await auth.handler(await signInRequest(baseURL, google));
    expect(refused.status).toBe(404);
    expect(
      await fixture.control.db.selectFrom("user").select("id").execute(),
    ).toEqual([]);
    const signedIn = await auth.handler(await signInRequest(baseURL, apple));
    expect(signedIn.status).toBe(200);
    expect(
      await fixture.control.db.selectFrom("user").select("id").execute(),
    ).toHaveLength(1);
    // Confirming an account deletion with the provider that is off is refused as well.
    const confirmed = await auth.confirm(
      "someone",
      "google",
      "token",
      "nonce-0123456789abcdef",
      new AbortController().signal,
    );
    expect(confirmed).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});
