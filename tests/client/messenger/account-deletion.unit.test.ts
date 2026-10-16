import { expect, test } from "bun:test";
import type { SourceNetwork } from "@common/contracts/source";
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

function forgetting(
  options: {
    unerased?: readonly SourceNetwork[];
    databaseErased?: boolean;
  } = {},
) {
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
      eraseConnectors: async () => {
        forgotten.push("connectors");
        return options.unerased ?? [];
      },
      eraseDatabase: async () => {
        forgotten.push("database");
        return options.databaseErased ?? true;
      },
    },
  };
}

test("a confirmed deletion sends the password once and the phone forgets the account", async () => {
  const { client, sent } = scriptedClient(() => json({ kind: "deleted" }));
  const { forgotten, local } = forgetting();
  expect(await deleteAccount(client, "correct horse", local)).toBe("deleted");
  // The session goes first, then the connectors are erased, then the local
  // database is deleted, and the caches are cleared last so the screens read
  // the erased phone.
  expect(forgotten.slice(0, 2).sort()).toEqual(["installation", "session"]);
  expect(forgotten.slice(2)).toEqual(["connectors", "database", "caches"]);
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

const everyStep = [
  "caches",
  "connectors",
  "database",
  "installation",
  "session",
];

test("an account deleted while a step could not be erased says so, and the other steps still ran", async () => {
  const failures = [
    { unerased: ["instagram"] as const },
    { databaseErased: false },
    { unerased: ["whatsapp", "instagram"] as const, databaseErased: false },
  ];
  for (const failure of failures) {
    const { client } = scriptedClient(() => json({ kind: "deleted" }));
    const { forgotten, local } = forgetting(failure);
    const outcome = await deleteAccount(client, "correct horse", local);
    expect(outcome).toBe("deleted_unerased");
    // A failed step does not stop the rest, and the words name what remains.
    expect([...forgotten].sort()).toEqual(everyStep);
    expect(deletionText(outcome)).toContain("linked chats, drafts or filters");
  }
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
