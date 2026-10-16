import { expect, test } from "bun:test";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import {
  deleteAccount,
  deletionErrorText,
  deletionQuestion,
  deletionText,
  type DeleteOutcome,
} from "../../../packages/client/messenger/src/features/account/deletion";
import { ORIGIN, scriptedClient } from "./api.support";

// The app's account deletion (P3-15): the call confirms with the password, and the phone forgets its
// session, installation id and caches only once the server deleted the account.

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function forgetting() {
  const forgotten: string[] = [];
  const mark = (name: string) => async () => {
    forgotten.push(name);
  };
  return {
    forgotten,
    local: {
      forgetSession: mark("session"),
      forgetInstallation: mark("installation"),
      clearCaches: mark("caches"),
    },
  };
}

test("a confirmed deletion sends the password once and the phone forgets the account", async () => {
  const { client, sent } = scriptedClient(() => json({ kind: "deleted" }));
  const { forgotten, local } = forgetting();
  expect(await deleteAccount(client, "correct horse", local)).toBe("deleted");
  expect(forgotten.sort()).toEqual(["caches", "installation", "session"]);
  expect(sent).toEqual([
    {
      url: `${ORIGIN}/v2/me`,
      method: "DELETE",
      body: JSON.stringify({ password: "correct horse" }),
    },
  ]);
  // An account that was already deleted reads the same way.
  const again = scriptedClient(() => json({ kind: "existing" }));
  expect(await deleteAccount(again.client, "correct horse", local)).toBe(
    "deleted",
  );
});

test("a wrong password and an ended session forget nothing", async () => {
  const answers = [
    json({ kind: "password_incorrect" }, 403),
    json({ kind: "too_many_attempts", retryAfterSeconds: 900 }, 429),
    json({ kind: "unauthenticated" }, 401),
  ];
  const { client } = scriptedClient(() => answers.shift()!);
  const { forgotten, local } = forgetting();
  const outcomes: DeleteOutcome[] = [];
  for (let index = 0; index < 3; index++)
    outcomes.push(await deleteAccount(client, "guess", local));
  expect(outcomes).toEqual([
    "password_incorrect",
    "too_many_attempts",
    "signed_out",
  ]);
  expect(forgotten).toEqual([]);
  expect(outcomes.map(deletionText)).toEqual([
    "That is not your password. Nothing was deleted.",
    "Too many wrong passwords. Nothing was deleted. Try again later.",
    "Your session ended. Sign in again to delete your account.",
  ]);
});

test("an answer the app cannot read, an old app and an empty password fail without forgetting", async () => {
  const { forgotten, local } = forgetting();
  const newer = scriptedClient(() => json({ kind: "queued_for_review" }));
  expect(
    await deleteAccount(newer.client, "password", local).catch(
      (error: unknown) => error,
    ),
  ).toBeInstanceOf(ApiError);
  const old = scriptedClient(() =>
    json({ kind: "upgrade_required", minVersion: "2.0.0" }, 426),
  );
  const upgrade = await deleteAccount(old.client, "password", local).catch(
    (error: unknown) => error,
  );
  expect(deletionErrorText(upgrade)).toBe(
    "Update the app to delete your account.",
  );
  const empty = await deleteAccount(newer.client, "", local).catch(
    (error: unknown) => error,
  );
  expect(deletionErrorText(empty)).toBe(
    "Enter your password to delete your account.",
  );
  expect(deletionErrorText(new Error("offline"))).toBe(
    "Could not reach the account service. Nothing was deleted. Try again.",
  );
  expect(forgotten).toEqual([]);
});

test("the question names what is erased and what stays", () => {
  const question = deletionQuestion();
  for (const named of [
    "memories",
    "suggestions",
    "account data",
    "paid groups you own",
    "everyone else keeps their own memories",
    "cannot be undone",
  ])
    expect(question).toContain(named);
  expect(deletionText(undefined)).toBe("");
  expect(deletionText("deleted")).toBe("");
});
