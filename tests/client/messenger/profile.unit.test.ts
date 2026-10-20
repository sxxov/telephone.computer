import { expect, test } from "bun:test";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import {
  profileErrorText,
  saveProfileName,
} from "../../../packages/client/messenger/src/features/account/profile";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import { ORIGIN, scriptedClient } from "./api.support";

// The name a person goes by (M13): read with the account, saved from About You.

const me = {
  userId: "user-a",
  email: "person@example.test",
  emailVerified: true,
};

test("the account carries the name, or none", async () => {
  const named = scriptedClient(() => Response.json({ ...me, name: "Aisha" }));
  const result = await named.client.call(routes.me, undefined);
  expect(result).toMatchObject({
    kind: "response",
    status: 200,
    body: { name: "Aisha" },
  });
  const unnamed = scriptedClient(() => Response.json({ ...me, name: null }));
  expect(await unnamed.client.call(routes.me, undefined)).toMatchObject({
    kind: "response",
    body: { name: null },
  });
});

test("the account carries the providers that sign it in, and an older API's answer without them still reads", async () => {
  const linked = scriptedClient(() =>
    Response.json({ ...me, name: null, providers: ["apple", "google"] }),
  );
  expect(await linked.client.call(routes.me, undefined)).toMatchObject({
    kind: "response",
    status: 200,
    body: { providers: ["apple", "google"] },
  });
  // An API from before the providers were added says nothing; the response is the same account.
  const older = scriptedClient(() => Response.json({ ...me, name: "Aisha" }));
  const result = await older.client.call(routes.me, undefined);
  expect(result).toMatchObject({ kind: "response", status: 200 });
  expect(result.kind === "response" && "providers" in result.body).toBe(false);
  // The set is closed: a provider this app does not know is not a valid answer.
  const unknown = scriptedClient(() =>
    Response.json({ ...me, name: null, providers: ["facebook"] }),
  );
  expect(
    await unknown.client
      .call(routes.me, undefined)
      .catch((error: unknown) => error),
  ).toMatchObject({ code: "invalid_response" });
});

test("saving sends the trimmed name once, and answers the name the account now has", async () => {
  const { client, sent } = scriptedClient(() =>
    Response.json({ ...me, name: "Aisha Rahman" }),
  );
  expect(await saveProfileName(client, "  Aisha Rahman ", null)).toEqual({
    name: "Aisha Rahman",
  });
  expect(sent).toEqual([
    {
      url: `${ORIGIN}/v2/me`,
      method: "PATCH",
      body: JSON.stringify({ name: "Aisha Rahman" }),
    },
  ]);
  // A name the account already has is not sent again.
  expect(
    await saveProfileName(client, "Aisha Rahman ", "Aisha Rahman"),
  ).toEqual({
    name: "Aisha Rahman",
  });
  expect(sent).toHaveLength(1);
});

test("a name the app should not have sent, a session that ended and an offline phone each say so", async () => {
  const invalid = scriptedClient(() =>
    Response.json({ kind: "invalid_request" }, { status: 400 }),
  );
  const refused = await saveProfileName(invalid.client, "x", null).catch(
    (error: unknown) => error,
  );
  expect(refused).toBeInstanceOf(ApiError);
  expect(profileErrorText(refused)).toBe(
    "That name cannot be used. Try another.",
  );
  const signedOut = scriptedClient(() =>
    Response.json({ kind: "unauthenticated" }, { status: 401 }),
  );
  const ended = await saveProfileName(signedOut.client, "Aisha", null).catch(
    (error: unknown) => error,
  );
  expect(profileErrorText(ended)).toBe("Your session ended. Sign in again.");
  const upgrade = scriptedClient(() =>
    Response.json(
      { kind: "upgrade_required", minVersion: "2.0.0" },
      { status: 426 },
    ),
  );
  const old = await saveProfileName(upgrade.client, "Aisha", null).catch(
    (error: unknown) => error,
  );
  expect(profileErrorText(old)).toBe("Update the app to save your name.");
  expect(profileErrorText(new Error("offline"))).toBe(
    "Could not save your name. Check your connection and try again.",
  );
  // Nothing the app cannot read is taken as saved.
  const odd = scriptedClient(() => Response.json({ kind: "future" }));
  expect(
    await saveProfileName(odd.client, "Aisha", null).catch(
      (error: unknown) => error,
    ),
  ).toBeInstanceOf(ApiError);
});
